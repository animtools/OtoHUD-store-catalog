#!/usr/bin/env node
/**
 * OtoHUD の公式ストアのカタログ（形の番号 2）を、台帳から機械で作る（OtoHUD の票 T35。前の道具は票 P12 の build-free-catalog.mjs）。
 * 形の決まりは OtoHUD のリポの docs/spec/store_catalog_v2.md。
 *
 *   node scripts/build-catalog.mjs --ledger <台帳 ledger.json> --packs <署名つきの .otopack の焼き上がり> \
 *        --release-tag <配布のリポの Releases のタグ> --out <出力の先> [--out <出力の先2>] [--published-at 2026-12-10T00:00:00Z]
 *   …同じ引数に --check   # 書かずに、出力の先がいま作る物と同じかだけを見る（違えば終了 1）
 *   …同じ引数に --files-out <フォルダ>   # 無料のパックのファイルの写しを <フォルダ>/packs/ に置く（OtoHUD の票 T37。下の「写し」）
 *
 * 台帳と焼き上がりは、環境 OTOHUD_LEDGER・OTOHUD_PACKS でも渡せる。渡されなければ止まる（手元のパスは書かない）。
 *
 * 決まり:
 * - 載せるのは、台帳の「無料／有料」が「無料」で、状態が「仕上げ済み」の物だけ。有料の物は、売り出すまで載せない。金額は書かない。
 * - 出すのは、道具が作った物だけ: 出力の先ごとに `catalog.json` と `store/<id>-catalog.png`（幅 440px に縮めた絵）。
 *   `--out` を2つ渡すと、両方に同じ物を出す（サイトの置き場の写し先と、控えの置き場）。
 * - パックのファイル（.otopack）は出力に置かない。カタログの `files[].url` は、配布のリポ（animtools/OtoHUD）の Releases の URL
 *   （`https://github.com/animtools/OtoHUD/releases/download/<タグ>/<ファイル名>`）。Releases に置くのは開発者の公開のクリック。
 *   ハッシュと大きさは、焼き上がりの実物から取り、台帳のハッシュと照らす（合わなければ止まる）。
 * - 出力の先の `store/` に道具が作っていない物がある・出力の先に .otopack がある → 止まる（消さない）。
 * - 写し（`--files-out`。渡さなければ、いままでと同じで、パックのファイルはどこにも置かない）:
 *   アプリが無料のパックをアプリの中で落とす所（`https://store.animtools.dev/otohud/packs/<ファイル名>`）に置く物。サイトの置き場のフォルダを渡す。
 *   **控えの置き場（公開のリポ）には渡さない**（公開のリポにパックのファイルを置かない）。
 *   写すのは、カタログの `files[]` に載る物（＝無料の物）だけ。**有料の物は、どんな引数でも写さない。**
 *   写した後に、写しの SHA-256 と大きさを、カタログの値と照らす（合わなければ止まる）。`--check` は、写しがあって合っている事も見る。
 *   `<フォルダ>/packs/` に、いま写す物でない物がある → 止まる（消さない）。
 * - 文（name・summary）は手で写さない: 台帳の「表示名」「ひとこと」。
 * - published_at は `--published-at` があればそれ、無ければ1つ目の出力の先のいまのカタログの同じ id の値、それも無ければいまの時刻。
 *   updated_at は、品物が前と同じなら前の値のまま（作り直すたびに差が出ないように）。
 *
 * 読む物（書き換えない）: 台帳・保管庫・焼き上がり。書く物: 出力の先の catalog.json と store/ だけ。ネットワークへは出ない。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

const SCHEMA = 2
const MIN_APP_VERSION = '0.1.0'
/** カードの絵を置く住所（サイトの置き場。アプリが先に読む住所と同じ所。OtoHUD の src/utils/storeUrlPolicy.ts） */
const ASSET_BASE = 'https://store.animtools.dev/otohud/'
const RELEASES_BASE = 'https://github.com/animtools/OtoHUD/releases/download/'
const THUMB_WIDTH = 440
const FREE = '無料'
const PAID = '有料'
/** manifest の pack_type → カタログの kind */
const KIND_OF = { se: 'sound_pack', voice: 'sound_pack', ambience: 'sound_pack' }

function parseArgs(argv) {
  const o = { ledger: process.env.OTOHUD_LEDGER || null, packs: process.env.OTOHUD_PACKS || null, out: [], filesOut: null, tag: null, check: false, publishedAt: null, now: isoSeconds(new Date()) }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const next = () => {
      const v = argv[++i]
      if (v === undefined) throw new Error(`${a} needs a value`)
      return v
    }
    if (a === '--ledger') o.ledger = next()
    else if (a === '--packs') o.packs = next()
    else if (a === '--out') o.out.push(path.resolve(next()))
    else if (a === '--release-tag') o.tag = next()
    else if (a === '--files-out') {
      if (o.filesOut) throw new Error('--files-out is given twice')
      o.filesOut = path.resolve(next())
    }
    else if (a === '--published-at') {
      const d = new Date(next())
      if (Number.isNaN(d.getTime())) throw new Error('--published-at: not a date')
      o.publishedAt = isoSeconds(d)
    } else if (a === '--check') o.check = true
    else throw new Error(`unknown argument: ${a}`)
  }
  if (!o.ledger) throw new Error('the ledger path is not given: pass --ledger <path to ledger.json> (or set OTOHUD_LEDGER)')
  if (!o.packs) throw new Error('the signed packs folder is not given: pass --packs <folder of the signed .otopack files> (or set OTOHUD_PACKS)')
  if (!o.out.length) throw new Error('no output: pass --out <folder> (twice for the site copy and the fallback)')
  if (!o.tag || !/^[A-Za-z0-9._+-]+$/.test(o.tag)) throw new Error('pass --release-tag <tag of the OtoHUD release that carries the free packs> (letters, digits, . _ + - only)')
  if (new Set(o.out).size !== o.out.length) throw new Error('the same --out is given twice')
  return o
}

const isoSeconds = (d) => d.toISOString().replace(/\.\d{3}Z$/, 'Z')
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex')
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''))

// ── PNG（8bit の RGB / RGBA、インターレース無し）を読み、面積の平均で縮め、RGB の PNG に書く。外のライブラリは使わない ──
const PNG_SIG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
function decodePng(buf) {
  if (!buf.subarray(0, 8).equals(PNG_SIG)) throw new Error('not a PNG')
  let pos = 8
  let ihdr = null
  const idat = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString('latin1', pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === 'IHDR') ihdr = { w: data.readUInt32BE(0), h: data.readUInt32BE(4), depth: data[8], ctype: data[9], interlace: data[12] }
    else if (type === 'IDAT') idat.push(data)
    else if (type === 'IEND') break
    pos += 12 + len
  }
  if (!ihdr || ihdr.depth !== 8 || ![2, 6].includes(ihdr.ctype) || ihdr.interlace !== 0) {
    throw new Error(`unsupported PNG (need 8-bit RGB/RGBA, not interlaced): ${JSON.stringify(ihdr)}`)
  }
  const bpp = ihdr.ctype === 6 ? 4 : 3
  const raw = zlib.inflateSync(Buffer.concat(idat))
  const stride = ihdr.w * bpp
  const px = Buffer.alloc(ihdr.h * stride)
  for (let y = 0; y < ihdr.h; y++) {
    const f = raw[y * (stride + 1)]
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    const row = px.subarray(y * stride, (y + 1) * stride)
    const up = y > 0 ? px.subarray((y - 1) * stride, y * stride) : null
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? row[x - bpp] : 0
      const b = up ? up[x] : 0
      const c = up && x >= bpp ? up[x - bpp] : 0
      let v = src[x]
      if (f === 1) v += a
      else if (f === 2) v += b
      else if (f === 3) v += (a + b) >> 1
      else if (f === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      } else if (f !== 0) throw new Error(`bad PNG filter ${f}`)
      row[x] = v & 255
    }
  }
  // RGBA は黒の上に置いて RGB にする（カードの絵は不透明の前提）
  const rgb = Buffer.alloc(ihdr.w * ihdr.h * 3)
  for (let i = 0, j = 0; i < px.length; i += bpp, j += 3) {
    const al = bpp === 4 ? px[i + 3] / 255 : 1
    rgb[j] = Math.round(px[i] * al)
    rgb[j + 1] = Math.round(px[i + 1] * al)
    rgb[j + 2] = Math.round(px[i + 2] * al)
  }
  return { w: ihdr.w, h: ihdr.h, rgb }
}

function shrink({ w, h, rgb }, dw) {
  if (dw >= w) return { w, h, rgb }
  const dh = Math.max(1, Math.round((h * dw) / w))
  const out = Buffer.alloc(dw * dh * 3)
  const sx = w / dw
  const sy = h / dh
  for (let y = 0; y < dh; y++) {
    const y0 = y * sy
    const y1 = y0 + sy
    for (let x = 0; x < dw; x++) {
      const x0 = x * sx
      const x1 = x0 + sx
      const acc = [0, 0, 0]
      let wsum = 0
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
        const wy = Math.min(y1, yy + 1) - Math.max(y0, yy)
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
          const wgt = wy * (Math.min(x1, xx + 1) - Math.max(x0, xx))
          const k = (yy * w + xx) * 3
          acc[0] += rgb[k] * wgt
          acc[1] += rgb[k + 1] * wgt
          acc[2] += rgb[k + 2] * wgt
          wsum += wgt
        }
      }
      const o = (y * dw + x) * 3
      out[o] = Math.round(acc[0] / wsum)
      out[o + 1] = Math.round(acc[1] / wsum)
      out[o + 2] = Math.round(acc[2] / wsum)
    }
  }
  return { w: dw, h: dh, rgb: out }
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf) {
  let c = 0xffffffff
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(td))
  return Buffer.concat([len, td, crc])
}
function encodePng({ w, h, rgb }) {
  const stride = w * 3
  const raw = Buffer.alloc(h * (stride + 1))
  for (let y = 0; y < h; y++) {
    // 行ごとに Paeth（写真の絵で小さくなりやすい）
    raw[y * (stride + 1)] = 4
    for (let x = 0; x < stride; x++) {
      const v = rgb[y * stride + x]
      const a = x >= 3 ? rgb[y * stride + x - 3] : 0
      const b = y > 0 ? rgb[(y - 1) * stride + x] : 0
      const c = y > 0 && x >= 3 ? rgb[(y - 1) * stride + x - 3] : 0
      const p = a + b - c
      const pa = Math.abs(p - a)
      const pb = Math.abs(p - b)
      const pc = Math.abs(p - c)
      const pred = pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      raw[y * (stride + 1) + 1 + x] = (v - pred) & 255
    }
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  return Buffer.concat([PNG_SIG, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))])
}

// ── 台帳の1行から、カタログの1行と、出す絵を決める。合わない所があれば投げる ──
function planItem(row, o) {
  const id = row.id
  const version = row['版']
  const want = String(row['otopack_SHA-256'] || '').toLowerCase()
  if (!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(id)) throw new Error(`${id}: not a usable id`)
  if (!/^\d+\.\d+\.\d+$/.test(version || '')) throw new Error(`${id}: ledger 版 "${version}" is not x.y.z`)
  if (!/^[0-9a-f]{64}$/.test(want)) throw new Error(`${id}: the ledger has no otopack_SHA-256`)
  if (row['状態'] !== '仕上げ済み') throw new Error(`${id}: ledger state is "${row['状態']}", not 仕上げ済み`)
  if (!row['表示名'] || !row['ひとこと']) throw new Error(`${id}: the ledger has no 表示名 or ひとこと`)
  const packName = `${id}-${version}.otopack`
  const packFile = path.join(o.packs, packName)
  if (!fs.existsSync(packFile)) throw new Error(`${id}: ${packName} not found in --packs`)
  const packBytes = fs.readFileSync(packFile)
  const got = sha256(packBytes)
  if (got !== want) throw new Error(`${id}: ${packName} SHA-256 ${got} != ledger ${want}`)
  const home = row['所在']
  const manifest = readJson(path.join(home, 'pack_contents', 'manifest.json'))
  if (manifest.id !== id || manifest.version !== version) throw new Error(`${id}: vault manifest is ${manifest.id} ${manifest.version}, ledger is ${id} ${version}`)
  if (manifest.name !== row['表示名']) throw new Error(`${id}: vault manifest name "${manifest.name}" != ledger 表示名 "${row['表示名']}"`)
  const kind = KIND_OF[manifest.pack_type]
  if (!kind) throw new Error(`${id}: unknown pack_type ${manifest.pack_type}`)
  const imgSrc = path.join(home, 'store', 'catalog_16x10.png')
  if (!fs.existsSync(imgSrc)) throw new Error(`${id}: the vault has no store/catalog_16x10.png`)
  const img = shrink(decodePng(fs.readFileSync(imgSrc)), THUMB_WIDTH)
  const imgName = `${id}-catalog.png`
  const item = {
    id,
    kind,
    min_app_version: MIN_APP_VERSION,
    version,
    name: row['表示名'],
    summary: row['ひとこと'],
    thumbnail: `${ASSET_BASE}store/${imgName}`,
    price: { kind: 'free' },
    files: [{ type: 'otopack', url: `${RELEASES_BASE}${o.tag}/${packName}`, sha256: got, size: packBytes.length }],
    purchase_url: null,
    published_at: null, // main で決める
  }
  return { item, imgName, imgBytes: encodePng(img), imgSize: `${img.w}x${img.h}`, packFile, packName }
}

/** 写しの先の `packs/` に、いま写す物でない物が無いか（消さない） */
function packStrangers(filesOut, packNames) {
  const dir = path.join(filesOut, 'packs')
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((f) => !packNames.has(f)).map((f) => `packs/${f}`)
}

/** 写し1つが、カタログの値（SHA-256・大きさ）と合っているか。合っていなければ理由 */
function copyProblem(file, want) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return 'missing'
  const bytes = fs.readFileSync(file)
  if (bytes.length !== want.size) return `size ${bytes.length} != catalog ${want.size}`
  const got = sha256(bytes)
  return got === want.sha256 ? null : `SHA-256 ${got} != catalog ${want.sha256}`
}

/** 出力の先に、道具が作っていない物・パックのファイルが無いか（消さない）。`allowedPacks` は、この出力の先が写しの先でもあるときの `packs/<名前>` */
function strangers(outDir, imgNames, allowedPacks = new Set()) {
  const found = []
  const storeDir = path.join(outDir, 'store')
  if (fs.existsSync(storeDir)) for (const f of fs.readdirSync(storeDir)) if (!imgNames.has(f)) found.push(`store/${f}`)
  const walk = (dir, rel, depth) => {
    if (depth > 3 || !fs.existsSync(dir)) return
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === '.git' || e.name === 'node_modules') continue
      const r = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory()) walk(path.join(dir, e.name), r, depth + 1)
      else if (/\.(otopack|otouipack)$/i.test(e.name) && !allowedPacks.has(r)) found.push(r)
    }
  }
  walk(outDir, '', 0)
  return [...new Set(found)]
}

function main() {
  const o = parseArgs(process.argv.slice(2))
  const rows = readJson(o.ledger).items
  const free = rows.filter((r) => r['無料／有料'] === FREE)
  const paidIds = new Set(rows.filter((r) => r['無料／有料'] === PAID).map((r) => r.id))
  if (!free.length) throw new Error('the ledger has no free pack')

  const firstCatalog = path.join(o.out[0], 'catalog.json')
  const current = fs.existsSync(firstCatalog) ? readJson(firstCatalog) : null
  const prevItems = current && current.schema === SCHEMA && Array.isArray(current.items) ? current.items : []
  const prevById = new Map(prevItems.map((it) => [it.id, it]))

  const plans = free.map((r) => planItem(r, o))
  for (const p of plans) p.item.published_at = o.publishedAt || prevById.get(p.item.id)?.published_at || o.now
  const items = plans.map((p) => p.item)
  if (items.some((it) => paidIds.has(it.id))) throw new Error('a paid pack would be listed')
  const sameItems = JSON.stringify(prevItems) === JSON.stringify(items)
  const catalog = { schema: SCHEMA, updated_at: sameItems && current?.updated_at ? current.updated_at : o.now, items }
  const catalogText = JSON.stringify(catalog, null, 2) + '\n'
  if (/\b(amount|currency|JPY|USD)\b/.test(catalogText)) throw new Error('the catalog would carry a price')

  const imgNames = new Set(plans.map((p) => p.imgName))
  // 写す物は、カタログの files[] に載る物だけ（＝無料の物）。名前は Releases の URL の末尾と同じ。有料の id の物が混ざれば止まる
  const copies = !o.filesOut
    ? []
    : plans.map((p) => {
        const f = p.item.files[0]
        if (p.item.files.length !== 1 || !f.url.endsWith(`/${p.packName}`)) throw new Error(`${p.item.id}: the file to copy is not the one in the catalog`)
        if (p.item.price.kind !== 'free' || paidIds.has(p.item.id) || [...paidIds].some((id) => p.packName.startsWith(`${id}-`))) throw new Error(`${p.packName}: a paid pack would be copied`)
        return { name: p.packName, src: p.packFile, dest: path.join(o.filesOut, 'packs', p.packName), want: { sha256: f.sha256, size: f.size } }
      })
  const packNames = new Set(copies.map((c) => c.name))
  const allowedPacks = new Set(copies.map((c) => `packs/${c.name}`))
  const problems = []
  for (const outDir of o.out) {
    if (!fs.existsSync(outDir)) {
      if (o.check) problems.push(`${outDir}: not found`)
      continue
    }
    const allowed = o.filesOut && outDir === o.filesOut ? allowedPacks : new Set()
    for (const s of strangers(outDir, imgNames, allowed)) problems.push(`${path.join(outDir, s)}: not made by this tool (not removed; check by hand)`)
  }
  if (o.filesOut) {
    if (!fs.existsSync(o.filesOut) && o.check) problems.push(`${o.filesOut}: not found`)
    for (const s of packStrangers(o.filesOut, packNames)) problems.push(`${path.join(o.filesOut, s)}: not a free pack of the catalog (not removed; check by hand)`)
  }
  if (problems.length && !o.check) throw new Error(`stopped:\n  ${problems.join('\n  ')}`)

  if (o.check) {
    for (const outDir of o.out) {
      const cf = path.join(outDir, 'catalog.json')
      if (!fs.existsSync(cf)) {
        problems.push(`${cf}: missing`)
        continue
      }
      const have = readJson(cf)
      const strip = (c) => JSON.stringify({ ...c, updated_at: undefined, items: (c.items || []).map((it) => (o.publishedAt ? it : { ...it, published_at: undefined })) })
      if (strip(have) !== strip(catalog)) problems.push(`${cf}: differs from the ledger and the signed packs`)
      for (const p of plans) {
        const f = path.join(outDir, 'store', p.imgName)
        if (!fs.existsSync(f) || !fs.readFileSync(f).equals(p.imgBytes)) problems.push(`${f}: missing or not the shrunk vault image`)
      }
    }
    for (const c of copies) {
      const why = copyProblem(c.dest, c.want)
      if (why) problems.push(`${c.dest}: ${why}`)
    }
    if (problems.length) {
      console.error(`[check] ${problems.length} problem(s):\n  ${problems.join('\n  ')}`)
      process.exit(1)
    }
    console.log(
      `[check] ok: ${items.length} item(s) (${items.map((it) => it.id).join(', ')}) in ${o.out.length} output(s)` +
        (o.filesOut ? `; ${copies.length} free pack file(s) in ${path.join(o.filesOut, 'packs')}` : ''),
    )
    return
  }

  for (const outDir of o.out) {
    fs.mkdirSync(path.join(outDir, 'store'), { recursive: true })
    for (const p of plans) fs.writeFileSync(path.join(outDir, 'store', p.imgName), p.imgBytes)
    fs.writeFileSync(path.join(outDir, 'catalog.json'), catalogText, 'utf8')
    console.log(`${outDir}: catalog.json (${items.length} item(s)) and store/ (${plans.length} image(s))`)
  }
  if (o.filesOut) {
    fs.mkdirSync(path.join(o.filesOut, 'packs'), { recursive: true })
    for (const c of copies) {
      fs.copyFileSync(c.src, c.dest)
      const why = copyProblem(c.dest, c.want)
      if (why) throw new Error(`${c.dest}: the copy does not match the catalog (${why})`)
    }
    console.log(`${path.join(o.filesOut, 'packs')}: ${copies.length} free pack file(s) (${copies.map((c) => c.name).join(', ')})`)
  }
  for (const p of plans) console.log(`  ${p.item.id}: image ${p.imgSize}, published_at ${p.item.published_at}`)
  console.log(`\nupload these files to the OtoHUD release "${o.tag}" (developer's click; names must stay as they are):`)
  for (const p of plans) console.log(`  ${p.packFile}\n    sha256 ${p.item.files[0].sha256}  ${p.item.files[0].size} bytes`)
}

try {
  main()
} catch (e) {
  console.error(`error: ${e.message || e}`)
  process.exit(1)
}
