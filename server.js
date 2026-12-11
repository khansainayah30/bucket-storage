const express = require('express');
const multer = require('multer');
const path = require('path');
const crypto = require('crypto');
const { supabase, storage } = require('./lib');

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10 MB
const ALLOWED = {
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};
const BUCKET_RE = /^[a-z0-9-]{3,40}$/;
const FOLDER_RE = /^[A-Za-z0-9_\-. ]{1,60}$/;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE, files: 20 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(fileName(file.originalname)).toLowerCase();
    if (!ALLOWED[ext]) return cb(new HttpError(400, 'Format tidak didukung. Gunakan PDF, DOCX, XLSX, PPTX atau JPG.'));
    cb(null, true);
  },
});

// multer membaca nama file sebagai latin1; ubah ke UTF-8 agar nama berbahasa Indonesia aman
function fileName(name) {
  return Buffer.from(name, 'latin1').toString('utf8');
}

const h = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const must = ({ data, error }) => { if (error) throw error; return data; };

function fileView(f) {
  return {
    id: f.id,
    bucket_id: f.bucket_id,
    folder_id: f.folder_id,
    original_name: f.original_name,
    mime_type: f.mime_type,
    size: Number(f.size),
    uploaded_at: f.uploaded_at,
    url: storage.getPublicUrl(f.storage_path).data.publicUrl,
    download_url: storage.getPublicUrl(f.storage_path, { download: f.original_name }).data.publicUrl,
  };
}

async function removeObjects(paths) {
  for (let i = 0; i < paths.length; i += 100) {
    const { error } = await storage.remove(paths.slice(i, i + 100));
    if (error) throw error;
  }
}

function subtreeIds(all, rootId) {
  const ids = [rootId];
  let frontier = [rootId];
  while (frontier.length) {
    const next = all.filter((f) => frontier.includes(f.parent_id)).map((f) => f.id);
    ids.push(...next);
    frontier = next;
  }
  return ids;
}

function folderChain(folderId, map) {
  const chain = [];
  let cur = folderId ? map.get(folderId) : null;
  while (cur) { chain.unshift(cur); cur = cur.parent_id ? map.get(cur.parent_id) : null; }
  return chain;
}

async function getBucket(id) {
  const { data, error } = await supabase.from('buckets').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, 'Bucket tidak ditemukan.');
  return data;
}

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/health', (req, res) => res.json({ status: 'ok' }));

// ---------- Bucket ----------
app.get('/api/buckets', h(async (req, res) => {
  const buckets = must(await supabase.from('buckets').select('*').order('created_at'));
  const files = must(await supabase.from('files').select('bucket_id,size'));
  const stats = {};
  for (const f of files) {
    const s = (stats[f.bucket_id] ||= { count: 0, size: 0 });
    s.count += 1; s.size += Number(f.size);
  }
  const list = buckets.map((b) => ({
    ...b,
    file_count: stats[b.id]?.count || 0,
    total_size: stats[b.id]?.size || 0,
  }));
  res.json({ buckets: list, total_size: list.reduce((a, b) => a + b.total_size, 0) });
}));

app.post('/api/buckets', h(async (req, res) => {
  const name = String(req.body.name || '').trim();
  if (!BUCKET_RE.test(name)) {
    throw new HttpError(400, 'Nama bucket 3-40 karakter: huruf kecil, angka, dan tanda hubung (-).');
  }
  const { data, error } = await supabase.from('buckets')
    .insert({ name, description: String(req.body.description || '').slice(0, 200) })
    .select().single();
  if (error) {
    if (error.code === '23505') throw new HttpError(409, `Bucket "${name}" sudah ada.`);
    throw error;
  }
  res.status(201).json(data);
}));

app.delete('/api/buckets/:id', h(async (req, res) => {
  const bucket = await getBucket(req.params.id);
  const files = must(await supabase.from('files').select('storage_path').eq('bucket_id', bucket.id));
  await removeObjects(files.map((f) => f.storage_path));
  must(await supabase.from('buckets').delete().eq('id', bucket.id));
  res.json({ deleted: bucket.name });
}));

// ---------- Isi bucket (folder + file) ----------
app.get('/api/buckets/:id/objects', h(async (req, res) => {
  const bucket = await getBucket(req.params.id);
  const folderId = req.query.folder || null;

  const allFolders = must(await supabase.from('folders').select('id,name,parent_id').eq('bucket_id', bucket.id));
  const map = new Map(allFolders.map((f) => [f.id, f]));
  if (folderId && !map.has(folderId)) throw new HttpError(404, 'Folder tidak ditemukan.');

  let fq = supabase.from('folders').select('*').eq('bucket_id', bucket.id).order('name');
  fq = folderId ? fq.eq('parent_id', folderId) : fq.is('parent_id', null);
  let lq = supabase.from('files').select('*').eq('bucket_id', bucket.id).order('original_name');
  lq = folderId ? lq.eq('folder_id', folderId) : lq.is('folder_id', null);

  const [folders, files] = [must(await fq), must(await lq)];
  res.json({
    bucket,
    crumbs: folderChain(folderId, map).map((f) => ({ id: f.id, name: f.name })),
    folders,
    files: files.map(fileView),
  });
}));

// ---------- Folder ----------
app.post('/api/buckets/:id/folders', h(async (req, res) => {
  const bucket = await getBucket(req.params.id);
  const name = String(req.body.name || '').trim();
  const parentId = req.body.parent_id || null;
  if (!FOLDER_RE.test(name)) {
    throw new HttpError(400, 'Nama folder 1-60 karakter: huruf, angka, spasi, garis bawah (_), tanda hubung (-), atau titik.');
  }
  if (parentId) {
    const { data } = await supabase.from('folders').select('id').eq('id', parentId).eq('bucket_id', bucket.id).maybeSingle();
    if (!data) throw new HttpError(404, 'Folder induk tidak ditemukan.');
  }
  let dq = supabase.from('folders').select('id').eq('bucket_id', bucket.id).ilike('name', name.replace(/[\\%_]/g, (m) => '\\' + m));
  dq = parentId ? dq.eq('parent_id', parentId) : dq.is('parent_id', null);
  if (must(await dq).length) throw new HttpError(409, `Folder "${name}" sudah ada di lokasi ini.`);

  const folder = must(await supabase.from('folders')
    .insert({ bucket_id: bucket.id, parent_id: parentId, name }).select().single());
  res.status(201).json(folder);
}));

app.delete('/api/folders/:id', h(async (req, res) => {
  const { data: folder } = await supabase.from('folders').select('*').eq('id', req.params.id).maybeSingle();
  if (!folder) throw new HttpError(404, 'Folder tidak ditemukan.');
  const all = must(await supabase.from('folders').select('id,parent_id').eq('bucket_id', folder.bucket_id));
  const ids = subtreeIds(all, folder.id);
  const files = must(await supabase.from('files').select('storage_path').in('folder_id', ids));
  await removeObjects(files.map((f) => f.storage_path));
  must(await supabase.from('folders').delete().eq('id', folder.id));
  res.json({ deleted: folder.name });
}));

// ---------- Upload ----------
app.post('/api/buckets/:id/upload', upload.array('files', 20), h(async (req, res) => {
  const bucket = await getBucket(req.params.id);
  const folderId = req.body.folder_id || null;
  if (folderId) {
    const { data } = await supabase.from('folders').select('id').eq('id', folderId).eq('bucket_id', bucket.id).maybeSingle();
    if (!data) throw new HttpError(404, 'Folder tujuan tidak ditemukan.');
  }
  if (!req.files?.length) throw new HttpError(400, 'Tidak ada file yang dipilih.');

  const created = [];
  for (const file of req.files) {
    const original = fileName(file.originalname);
    const ext = path.extname(original).toLowerCase();
    const storagePath = `${bucket.name}/${crypto.randomUUID()}${ext}`;

    const up = await storage.upload(storagePath, file.buffer, { contentType: ALLOWED[ext], upsert: false });
    if (up.error) throw up.error;

    const { data, error } = await supabase.from('files').insert({
      bucket_id: bucket.id, folder_id: folderId, original_name: original,
      storage_path: storagePath, mime_type: ALLOWED[ext], size: file.size,
    }).select().single();
    if (error) { await storage.remove([storagePath]); throw error; }
    created.push(fileView(data));
  }
  res.status(201).json({ files: created });
}));

// ---------- File ----------
app.delete('/api/files/:id', h(async (req, res) => {
  const { data: file } = await supabase.from('files').select('*').eq('id', req.params.id).maybeSingle();
  if (!file) throw new HttpError(404, 'File tidak ditemukan.');
  await removeObjects([file.storage_path]);
  must(await supabase.from('files').delete().eq('id', file.id));
  res.json({ deleted: file.original_name });
}));

// ---------- Pencarian ----------
app.get('/api/search', h(async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json({ q, files: [], folders: [] });
  const pattern = `%${q.replace(/[\\%_]/g, (m) => '\\' + m)}%`;
  const bucketId = req.query.bucket || null;

  let fileQ = supabase.from('files').select('*').ilike('original_name', pattern).order('original_name').limit(100);
  let folderQ = supabase.from('folders').select('*').ilike('name', pattern).order('name').limit(100);
  if (bucketId) { fileQ = fileQ.eq('bucket_id', bucketId); folderQ = folderQ.eq('bucket_id', bucketId); }

  const [files, folders] = [must(await fileQ), must(await folderQ)];
  const buckets = new Map(must(await supabase.from('buckets').select('id,name')).map((b) => [b.id, b.name]));
  const allFolders = new Map(must(await supabase.from('folders').select('id,name,parent_id')).map((f) => [f.id, f]));
  const pathOf = (bucketId, folderId) =>
    [buckets.get(bucketId), ...folderChain(folderId, allFolders).map((f) => f.name)].join('/') + '/';

  res.json({
    q,
    files: files.map((f) => ({ ...fileView(f), path: pathOf(f.bucket_id, f.folder_id) })),
    folders: folders.map((f) => ({ ...f, path: pathOf(f.bucket_id, f.parent_id) })),
  });
}));

// ---------- Penanganan error ----------
app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Ukuran file maksimal 10 MB.' : 'Gagal memproses upload.';
    return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: msg });
  }
  const status = err.status || 500;
  if (status >= 500) console.error(err);
  res.status(status).json({ error: status >= 500 ? 'Terjadi kesalahan pada server.' : err.message });
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Bucket Storage berjalan di http://localhost:${PORT}`));
