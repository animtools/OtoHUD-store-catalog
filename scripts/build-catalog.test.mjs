#!/usr/bin/env node
/**
 * build-catalog.mjs の試験（OtoHUD の票 T37: 無料のパックのファイルの写し `--files-out`）。
 *
 *   node --test scripts/build-catalog.test.mjs
 *
 * 作り物の台帳・保管庫・焼き上がり（一時フォルダの中。本物のパックではない）で道具を走らせる。
 * 本物の台帳・パック・鍵は読まない。ネットワークへは出ない。終わったら一時フォルダを消す。
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'

const TOOL = path.join(path.dirname(fileURLToPath(import.meta.url)), 'build-catalog.mjs')
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex')

/** 8bit RGB の小さな PNG（道具が読める形） */
function tinyPng(w = 8, h = 5) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    return c >>> 0
  })
  const crc = (buf) => {
    let c = 0xffffffff
    for (const b of buf) c = crcTable[(c ^ b) & 255] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data])
    const c = Buffer.alloc(4)
    c.writeUInt32BE(crc(td))
    return Buffer.concat([len, td, c])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw = Buffer.alloc(h * (w * 3 + 1), 0x40)
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const FREE_ID = 'com.otohud.test_free'
const PAID_ID = 'com.otohud.test_paid'
const FREE_NAME = `${FREE_ID}-1.0.0.otopack`
const PAID_NAME = `${PAID_ID}-1.0.0.otopack`

/** 作り物の一式: 無料1本と有料1本（どちらも焼き上がりのフォルダにファイルがある） */
function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'otohud-build-catalog-test-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const packs = path.join(root, 'signed')
  fs.mkdirSync(packs)
  const rows = [
    [FREE_ID, '無料', 'テストの無料', Buffer.from('pretend free pack bytes')],
    [PAID_ID, '有料', 'テストの有料', Buffer.from('pretend PAID pack bytes — must never be copied')],
  ].map(([id, price, name, bytes]) => {
    fs.writeFileSync(path.join(packs, `${id}-1.0.0.otopack`), bytes)
    const home = path.join(root, 'vault', id)
    fs.mkdirSync(path.join(home, 'pack_contents'), { recursive: true })
    fs.mkdirSync(path.join(home, 'store'), { recursive: true })
    fs.writeFileSync(path.join(home, 'pack_contents', 'manifest.json'), JSON.stringify({ id, version: '1.0.0', name, pack_type: 'se' }))
    fs.writeFileSync(path.join(home, 'store', 'catalog_16x10.png'), tinyPng())
    return { id, 版: '1.0.0', '無料／有料': price, 状態: '仕上げ済み', 表示名: name, ひとこと: 'ひとこと', 'otopack_SHA-256': sha256(bytes), 所在: home }
  })
  const ledger = path.join(root, 'ledger.json')
  fs.writeFileSync(ledger, JSON.stringify({ items: rows }))
  const run = (...args) => {
    const r = spawnSync(process.execPath, [TOOL, '--ledger', ledger, '--packs', packs, '--release-tag', 'v0.0.0-test', '--published-at', '2026-12-10T00:00:00Z', ...args], {
      encoding: 'utf8',
      env: { ...process.env, OTOHUD_LEDGER: '', OTOHUD_PACKS: '' },
    })
    return { code: r.status, out: `${r.stdout}${r.stderr}` }
  }
  return { root, packs, run, freeBytes: fs.readFileSync(path.join(packs, FREE_NAME)) }
}

/** `dir` の下の全ファイル（相対パス、`/` 区切り） */
function filesUnder(dir, rel = '') {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const r = rel ? `${rel}/${e.name}` : e.name
    return e.isDirectory() ? filesUnder(path.join(dir, e.name), r) : [r]
  })
}

test('without --files-out nothing changes: no pack file is written anywhere', (t) => {
  const f = fixture(t)
  const out = path.join(f.root, 'out')
  const r = f.run('--out', out)
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(filesUnder(out).sort(), ['catalog.json', `store/${FREE_ID}-catalog.png`])
  const catalog = JSON.parse(fs.readFileSync(path.join(out, 'catalog.json'), 'utf8'))
  assert.deepEqual(catalog.items.map((it) => it.id), [FREE_ID])
  assert.equal(f.run('--out', out, '--check').code, 0)
})

test('--files-out copies only the free files of the catalog into <folder>/packs/ and never a paid one', (t) => {
  const f = fixture(t)
  const out = path.join(f.root, 'out')
  const site = path.join(f.root, 'site')
  const r = f.run('--out', out, '--files-out', site)
  assert.equal(r.code, 0, r.out)
  assert.deepEqual(filesUnder(site), [`packs/${FREE_NAME}`])
  assert.ok(fs.readFileSync(path.join(site, 'packs', FREE_NAME)).equals(f.freeBytes))
  const catalog = JSON.parse(fs.readFileSync(path.join(out, 'catalog.json'), 'utf8'))
  const file = catalog.items[0].files[0]
  assert.equal(file.url, `https://github.com/animtools/OtoHUD/releases/download/v0.0.0-test/${FREE_NAME}`, 'the catalog shape does not change')
  assert.deepEqual(Object.keys(file), ['type', 'url', 'sha256', 'size'])
  assert.equal(file.sha256, sha256(f.freeBytes))
  // 有料の物は、出力の先にも写しの先にも無い（名前でも、中身でも）
  const paid = fs.readFileSync(path.join(f.packs, PAID_NAME))
  for (const dir of [out, site]) {
    for (const rel of filesUnder(dir)) {
      assert.ok(!rel.includes(PAID_ID), `${dir}/${rel}`)
      assert.ok(!fs.readFileSync(path.join(dir, rel)).equals(paid), `${dir}/${rel} is the paid pack`)
    }
  }
  // 出力の先（控えの置き場になる所）には、パックのファイルを置かない
  assert.deepEqual(filesUnder(out).filter((x) => /\.otopack$/.test(x)), [])
})

test('--files-out may be the same folder as --out (the site copy), and a second run is still clean', (t) => {
  const f = fixture(t)
  const site = path.join(f.root, 'site')
  const mirror = path.join(f.root, 'mirror')
  for (let i = 0; i < 2; i++) {
    const r = f.run('--out', site, '--out', mirror, '--files-out', site)
    assert.equal(r.code, 0, r.out)
  }
  assert.deepEqual(filesUnder(site).sort(), ['catalog.json', `packs/${FREE_NAME}`, `store/${FREE_ID}-catalog.png`])
  assert.deepEqual(filesUnder(mirror).sort(), ['catalog.json', `store/${FREE_ID}-catalog.png`])
  assert.equal(f.run('--out', site, '--out', mirror, '--files-out', site, '--check').code, 0)
  // 写しの先を渡さないと、出力の先のパックのファイルは、いままでどおり「道具が作っていない物」
  assert.equal(f.run('--out', site, '--out', mirror, '--check').code, 1)
})

test('--check sees a missing, changed or truncated copy', (t) => {
  const f = fixture(t)
  const out = path.join(f.root, 'out')
  const site = path.join(f.root, 'site')
  const args = ['--out', out, '--files-out', site]
  assert.equal(f.run(...args, '--check').code, 1, 'nothing copied yet')
  assert.equal(f.run(...args).code, 0)
  const ok = f.run(...args, '--check')
  assert.equal(ok.code, 0, ok.out)
  assert.match(ok.out, /1 free pack file\(s\)/)
  const copy = path.join(site, 'packs', FREE_NAME)
  const changed = Buffer.from(f.freeBytes)
  changed[0] ^= 1
  fs.writeFileSync(copy, changed)
  const r1 = f.run(...args, '--check')
  assert.equal(r1.code, 1)
  assert.match(r1.out, /SHA-256/)
  fs.writeFileSync(copy, f.freeBytes.subarray(0, 5))
  assert.match(f.run(...args, '--check').out, /size 5 != catalog/)
  fs.rmSync(copy)
  assert.match(f.run(...args, '--check').out, /missing/)
  // 書き直せば、また合う
  assert.equal(f.run(...args).code, 0)
  assert.equal(f.run(...args, '--check').code, 0)
})

test('a file in packs/ that is not a free pack of the catalog stops the tool and is not removed', (t) => {
  const f = fixture(t)
  const out = path.join(f.root, 'out')
  const site = path.join(f.root, 'site')
  const args = ['--out', out, '--files-out', site]
  assert.equal(f.run(...args).code, 0)
  // 人が手で置いた物（ここでは有料の名前の、中身は作り物のファイル）
  const stranger = path.join(site, 'packs', PAID_NAME)
  fs.writeFileSync(stranger, 'placed by hand')
  const r = f.run(...args)
  assert.equal(r.code, 1)
  assert.match(r.out, /not a free pack of the catalog/)
  assert.equal(fs.readFileSync(stranger, 'utf8'), 'placed by hand', 'not removed, not overwritten')
  assert.equal(f.run(...args, '--check').code, 1)
})

test('--files-out needs a value and is given once', (t) => {
  const f = fixture(t)
  const out = path.join(f.root, 'out')
  assert.equal(f.run('--out', out, '--files-out').code, 1)
  assert.equal(f.run('--out', out, '--files-out', path.join(f.root, 'a'), '--files-out', path.join(f.root, 'b')).code, 1)
  assert.deepEqual(filesUnder(path.join(f.root, 'a')), [])
})
