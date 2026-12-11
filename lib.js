require('dotenv').config();
const { createClient } = require('@supabase/supabase-js');

const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_KEY = process.env.SUPABASE_SECRET_KEY;
const STORAGE_BUCKET = process.env.STORAGE_BUCKET || 'bucket-storage';

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('SUPABASE_URL dan SUPABASE_SECRET_KEY belum diisi. Salin .env.example menjadi .env lalu isi nilainya.');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: false } });
const storage = supabase.storage.from(STORAGE_BUCKET);

module.exports = { supabase, storage, STORAGE_BUCKET };
