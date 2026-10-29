/**
 * HemiSwap swap log.
 *
 * Bound to the Google Sheet that should receive the rows:
 * open the sheet, then Extensions > Apps Script, and paste this file.
 *
 * Script property SWAP_LOG_SECRET must match the Vercel env var of the same
 * name (Project Settings > Script properties). The web app URL is
 * SWAP_LOG_WEBHOOK_URL.
 *
 * Deploy > New deployment > Web app.
 * Execute as: Me. Who has access: Anyone.
 * "Anyone" is required so the Vercel function can POST without a Google login.
 * The shared secret is what keeps random callers from appending rows.
 * Editing an existing deployment keeps the same URL.
 *
 * Columns:
 * Timestamp, Tx Hash, Explorer Link, Wallet, Token In, Amount In,
 * Token Out, Amount Out, USD Value.
 * The same tx hash is appended once.
 */

var HEADERS = [
  'Timestamp',
  'Tx Hash',
  'Explorer Link',
  'Wallet',
  'Token In',
  'Amount In',
  'Token Out',
  'Amount Out',
  'USD Value',
]

function doGet() {
  return jsonOut_({ ok: true, service: 'hemiswap-swap-log' })
}

function doPost(e) {
  var lock = LockService.getScriptLock()
  var locked = false
  try {
    locked = lock.tryLock(15000)
    if (!locked) return jsonOut_({ ok: false, error: 'busy' })

    var secret = String(PropertiesService.getScriptProperties().getProperty('SWAP_LOG_SECRET') || '').trim()
    var body = {}
    try {
      body = JSON.parse(e && e.postData && e.postData.contents ? e.postData.contents : '{}')
    } catch (err) {
      return jsonOut_({ ok: false, error: 'invalid json' })
    }
    if (!secret || typeof body.secret !== 'string' || body.secret !== secret) {
      return jsonOut_({ ok: false, error: 'unauthorized' })
    }

    var hash = String(body.txHash || '').trim().toLowerCase()
    if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) return jsonOut_({ ok: false, error: 'invalid hash' })

    var sheet = sheet_()
    var existing = sheet.getRange('B:B').createTextFinder(hash).matchCase(false).matchEntireCell(true).findNext()
    if (existing) return jsonOut_({ ok: true, duplicate: true })

    var row = sheet.getLastRow() + 1
    var range = sheet.getRange(row, 1, 1, HEADERS.length)
    range.setNumberFormats([['@', '@', '@', '@', '@', '@', '@', '@', '@']])
    range.setValues([[
      clip_(body.timestamp),
      hash,
      clip_(body.explorer),
      clip_(body.wallet),
      clip_(body.tokenIn),
      clip_(body.amountIn),
      clip_(body.tokenOut),
      clip_(body.amountOut),
      clip_(body.usdValue),
    ]])
    return jsonOut_({ ok: true, duplicate: false })
  } catch (err) {
    return jsonOut_({ ok: false, error: 'append failed' })
  } finally {
    if (locked) lock.releaseLock()
  }
}

function sheet_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet()
  if (!ss) throw new Error('Open this script from the swap log spreadsheet (Extensions > Apps Script).')
  var sheet = ss.getSheets()[0]
  if (sheet.getLastRow() === 0 || String(sheet.getRange(1, 1).getValue()) === '') {
    sheet.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold')
    sheet.setFrozenRows(1)
  }
  return sheet
}

function clip_(value) {
  var text = value == null ? '' : String(value)
  return text.length > 500 ? text.slice(0, 500) : text
}

function jsonOut_(body) {
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON)
}
