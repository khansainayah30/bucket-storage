// Membuat 5 bucket wajib beserta struktur foldernya. Aman dijalankan berulang kali.
const { supabase, storage, STORAGE_BUCKET } = require('./lib');

const STRUCTURE = {
  'bucket-akademik': {
    description: 'Penyimpanan data mahasiswa',
    folders: ['Data_Mahasiswa', 'Data_Nilai', 'Kartu_Rencana_Studi', 'Transkrip_Nilai'],
  },
  'bucket-dosen': {
    description: 'Penyimpanan data dosen',
    folders: ['Data_Dosen', 'RPS', 'Materi_Pengajaran'],
  },
  'bucket-materi': {
    description: 'Penyimpanan materi perkuliahan',
    folders: ['Modul_Kuliah', 'Slide_Presentasi', 'Video_Pembelajaran', 'Soal_Latihan'],
  },
  'bucket-administrasi': {
    description: 'Dokumen administrasi',
    folders: ['Surat_Masuk', 'Surat_Keluar', 'SK_Dekan', 'Laporan_Keuangan'],
  },
  'bucket-arsip': {
    description: 'Penyimpanan arsip akademik',
    folders: ['Arsip_2024', 'Arsip_2025', 'Arsip_2026'],
  },
};

async function main() {
  const probe = await storage.list('', { limit: 1 });
  if (probe.error) {
    console.error(`Storage bucket "${STORAGE_BUCKET}" tidak bisa diakses: ${probe.error.message}`);
    console.error('Pastikan bucket tersebut dibuat di Supabase Storage dan key di .env benar.');
    process.exit(1);
  }

  for (const [name, cfg] of Object.entries(STRUCTURE)) {
    let { data: bucket, error } = await supabase.from('buckets').select('*').eq('name', name).maybeSingle();
    if (error) throw error;
    if (!bucket) {
      ({ data: bucket, error } = await supabase.from('buckets').insert({ name, description: cfg.description }).select().single());
      if (error) throw error;
      console.log(`+ bucket ${name}`);
    } else {
      console.log(`= bucket ${name} (sudah ada)`);
    }

    for (const folder of cfg.folders) {
      const { data: exist, error: e1 } = await supabase.from('folders').select('id')
        .eq('bucket_id', bucket.id).is('parent_id', null).eq('name', folder).maybeSingle();
      if (e1) throw e1;
      if (!exist) {
        const { error: e2 } = await supabase.from('folders').insert({ bucket_id: bucket.id, parent_id: null, name: folder });
        if (e2) throw e2;
        console.log(`    + folder ${folder}`);
      }
    }
  }
  console.log('Seed selesai.');
}

main().catch((e) => { console.error('Seed gagal:', e.message || e); process.exit(1); });
