import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createClient } from '@supabase/supabase-js'

const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL
const key = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!url || !key) throw new Error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY')

const supabase = createClient(url, key, { auth: { persistSession: false } })

const DIR = process.env.INFRA_DIR || '../datas/FOR TRAINING/INFRA_DATA'

function parseCSV(text) {
  const rows = []
  let row = [], field = '', quoted = false
  const src = text.replace(/^\uFEFF/, '')

  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++ }
      else if (c === '"') quoted = false
      else field += c
    } else if (c === '"') quoted = true
    else if (c === ',') { row.push(field); field = '' }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = '' }
    else if (c !== '\r') field += c
  }
  if (field || row.length) { row.push(field); rows.push(row) }

  const [header, ...body] = rows
  return body
    .filter((r) => r.some((v) => v.trim()))
    .map((r) => Object.fromEntries(header.map((h, i) => [h.trim(), (r[i] ?? '').trim()])))
}

const read = (file) => parseCSV(readFileSync(path.join(DIR, file), 'utf8'))

function toDate(value) {
  const d = new Date(value)
  if (!value || Number.isNaN(d.getTime())) return null
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

function toCoords(value) {
  const [lat, lon] = (value || '').split(',').map((v) => parseFloat(v))
  return Number.isFinite(lat) && Number.isFinite(lon)
    ? { latitude: lat, longitude: lon }
    : { latitude: null, longitude: null }
}

const flood = read('INFRA-DATA - Flood and Drainage.csv').map((r) => ({
  infra_type: 'flood_drainage',
  project_name: r['PROJECT DESCRIPTION'],
  category: r['PROJECT DESCRIPTION'].split(' - ')[0],
  ...toCoords(r['LOCATION']),
  completion_date: toDate(r['ACTUAL COMPLETION DATE']),
}))

const roads = read('Zamboanga_City_Road_Projects_2021_2025.csv').map((r) => ({
  infra_type: 'road',
  project_name: r['Project Name'],
  category: r['Category'],
  ...toCoords(r['Map Coordinates']),
  completion_date: toDate(r['Actual Completion Date']),
}))

const records = [...flood, ...roads]

// Replace existing rows so the script can be re-run without duplicates
const { error: deleteError } = await supabase
  .from('infrastructure_projects')
  .delete()
  .in('infra_type', ['flood_drainage', 'road'])
if (deleteError) throw deleteError

const { error } = await supabase.from('infrastructure_projects').insert(records)
if (error) throw error

console.log(`Seeded ${flood.length} flood/drainage and ${roads.length} road projects`)