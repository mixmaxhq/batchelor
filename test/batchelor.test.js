'use strict';

/*
  Runs batches against a local HTTP server, each in a child process
  (test/fixtures/run-batch.js), with two builds of the library:

  - lib/batchelor.js: this package
  - test/fixtures/batchelor-2.0.2.js: a verbatim copy of lib/batchelor.js as
    published in batchelor@2.0.2, used as the reference

  Well-formed and other non-crashing responses must give identical results
  with both builds. Truncated or malformed multipart responses crash the
  process with 2.0.2 and must reach the caller as a single error with this
  package.
*/

var test = require('node:test');
var assert = require('node:assert');
var http = require('node:http');
var path = require('node:path');
var childProcess = require('node:child_process');

var FIXED = path.join(__dirname, '..', 'lib', 'batchelor.js');
var REFERENCE = path.join(__dirname, 'fixtures', 'batchelor-2.0.2.js');
var RUNNER = path.join(__dirname, 'fixtures', 'run-batch.js');

var BOUNDARY = 'batch_test_boundary';

function part(contentId, statusLine, body) {
  return '--' + BOUNDARY + '\r\n' +
    'Content-Type: application/http\r\n' +
    'Content-ID: ' + contentId + '\r\n' +
    '\r\n' +
    statusLine + '\r\n' +
    'Content-Type: application/json; charset=UTF-8\r\n' +
    '\r\n' +
    body + '\r\n';
}

var PARTS = [
  part('<response-a>', 'HTTP/1.1 200 OK', '{"id":"a","labels":["x","y"]}'),
  part('<response-b>', 'HTTP/1.1 404 Not Found', '{"error":{"code":404,"message":"Not Found"}}'),
  part('<response-c>', 'HTTP/1.1 204 No Content', ''),
  part('response-d', 'HTTP/1.1 200 OK', '{"id":"d"}')
];
var WELL_FORMED = PARTS.join('') + '--' + BOUNDARY + '--\r\n';
var MULTIPART = 'multipart/mixed; boundary=' + BOUNDARY;

//  Truncated in the middle of the second part's JSON body
var TRUNCATED = WELL_FORMED.slice(0, PARTS[0].length + 150);

var scenarios = {
  'well-formed': function (res) {
    res.writeHead(200, { 'Content-Type': MULTIPART });
    res.end(WELL_FORMED);
  },
  'well-formed-chunked': function (res) {
    //  Same body, written in small chunks that split boundaries and headers
    res.writeHead(200, { 'Content-Type': MULTIPART });
    var i = 0;
    (function next() {
      if (i >= WELL_FORMED.length) return res.end();
      res.write(WELL_FORMED.slice(i, i + 7));
      i += 7;
      setImmediate(next);
    })();
  },
  'quoted-boundary': function (res) {
    res.writeHead(200, { 'Content-Type': 'multipart/mixed; boundary="' + BOUNDARY + '"' });
    res.end(WELL_FORMED);
  },
  'status-500': function (res) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('server error');
  },
  'truncated-end': function (res) {
    //  The response ends cleanly but the multipart body stops mid-part
    res.writeHead(200, { 'Content-Type': MULTIPART });
    res.end(TRUNCATED);
  },
  'truncated-socket': function (res) {
    //  The connection drops mid-part
    res.writeHead(200, { 'Content-Type': MULTIPART });
    res.write(TRUNCATED);
    setTimeout(function () { res.socket.destroy(); }, 50);
  },
  'socket-drop-after-body': function (res) {
    //  The whole multipart body arrives, then the connection drops before the
    //  HTTP response is complete
    res.writeHead(200, { 'Content-Type': MULTIPART });
    res.write(WELL_FORMED);
    setTimeout(function () { res.socket.destroy(); }, 50);
  },
  'not-multipart': function (res) {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"ok":true}');
  },
  'invalid-part-json': function (res) {
    res.writeHead(200, { 'Content-Type': MULTIPART });
    res.end(part('<response-a>', 'HTTP/1.1 200 OK', '<html>not json</html>') + '--' + BOUNDARY + '--\r\n');
  }
};

var server;
var baseUrl;
var requestBodies = {};

test.before(function (t, done) {
  server = http.createServer(function (req, res) {
    var chunks = [];
    req.on('data', function (c) { chunks.push(c); });
    req.on('end', function () {
      var name = req.url.replace(/^\/batch\//, '').replace(/\?.*$/, '');
      var boundary = /boundary=([^;\s]+)/.exec(req.headers['content-type'] || '');
      var body = Buffer.concat(chunks).toString();
      if (boundary) body = body.split(boundary[1]).join('<boundary>');
      (requestBodies[name] = requestBodies[name] || []).push(body);
      scenarios[name](res);
    });
  });
  server.listen(0, '127.0.0.1', function () {
    baseUrl = 'http://127.0.0.1:' + server.address().port + '/batch/';
    done();
  });
});

test.after(function () {
  server.close();
});

function run(lib, scenario) {
  return new Promise(function (resolve) {
    var child = childProcess.spawn(process.execPath, [RUNNER, lib, baseUrl + scenario]);
    var stdout = '';
    var stderr = '';
    child.stdout.on('data', function (d) { stdout += d; });
    child.stderr.on('data', function (d) { stderr += d; });
    child.on('close', function (code) {
      var summary = null;
      try { summary = JSON.parse(stdout); } catch (e) { /* the child crashed */ }
      resolve({ code: code, stderr: stderr, summary: summary });
    });
  });
}

function assertCrashed(result, message) {
  assert.notStrictEqual(result.code, 0, 'expected the 2.0.2 process to crash');
  assert.match(result.stderr, message);
}

function assertSingleError(result) {
  assert.strictEqual(result.code, 0, 'process crashed: ' + result.stderr);
  assert.strictEqual(result.stderr, '');
  assert.strictEqual(result.summary.calls.length, 1, 'callback must fire exactly once');
  var args = result.summary.calls[0];
  assert.strictEqual(args.length, 1, 'callback(err) only');
  assert.ok(args[0].error, 'callback must receive an error');
  return args[0].error;
}

['well-formed', 'well-formed-chunked', 'quoted-boundary', 'status-500'].forEach(function (scenario) {
  test(scenario + ': identical result to 2.0.2', async function () {
    var reference = await run(REFERENCE, scenario);
    var fixed = await run(FIXED, scenario);

    assert.strictEqual(reference.code, 0, reference.stderr);
    assert.deepStrictEqual(fixed, reference);

    //  The outgoing batch request is unchanged too
    assert.strictEqual(requestBodies[scenario].length, 2);
    assert.strictEqual(requestBodies[scenario][1], requestBodies[scenario][0]);
  });
});

test('well-formed: parsed output', async function () {
  var result = await run(FIXED, 'well-formed');
  assert.strictEqual(result.summary.calls.length, 1);
  var args = result.summary.calls[0];
  assert.strictEqual(args[0], null);
  assert.deepStrictEqual(args[1].parts.map(function (p) { return [p.statusCode, p.headers['Content-ID'], p.body]; }), [
    ['200', '<a>', { id: 'a', labels: ['x', 'y'] }],
    ['404', '<b>', { error: { code: 404, message: 'Not Found' } }],
    ['204', '<c>', '']
  ]);
  assert.deepStrictEqual(args[2], { arrayWithKeys: { c: { tag: 'c-extend' }, d: { tag: 'd-extend' } } });
  assert.deepStrictEqual(result.summary.partCalls, [{
    response: {
      statusCode: '200',
      statusMessage: 'OK',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'Content-ID': 'd' },
      body: { id: 'd' }
    },
    extendData: { tag: 'd-extend' }
  }]);
});

test('truncated multipart body (response ends): 2.0.2 crashes, fixed returns one error', async function () {
  assertCrashed(await run(REFERENCE, 'truncated-end'), /Part terminated early due to unexpected end of multipart data/);
  assert.strictEqual(assertSingleError(await run(FIXED, 'truncated-end')), 'Unexpected end of multipart data');
});

test('truncated multipart body (connection drops): 2.0.2 crashes, fixed returns one error', async function () {
  assertCrashed(await run(REFERENCE, 'truncated-socket'), /Part terminated early due to unexpected end of multipart data/);
  assertSingleError(await run(FIXED, 'truncated-socket'));
});

test('connection drops after the multipart body: 2.0.2 calls back twice, fixed calls back once', async function () {
  assertCrashed(await run(REFERENCE, 'socket-drop-after-body'), /the deferred callback has already been called/);

  //  The complete body was parsed first, so the caller gets that result once
  //  and the later connection error is dropped
  var fixed = await run(FIXED, 'socket-drop-after-body');
  var wellFormed = await run(FIXED, 'well-formed');
  assert.strictEqual(fixed.code, 0, fixed.stderr);
  assert.strictEqual(fixed.stderr, '');
  assert.deepStrictEqual(fixed.summary, wellFormed.summary);
});

test('non-multipart 200 response: 2.0.2 crashes, fixed returns one error', async function () {
  assertCrashed(await run(REFERENCE, 'not-multipart'), /TypeError/);
  assert.strictEqual(assertSingleError(await run(FIXED, 'not-multipart')), 'Problem getting boundary data');
});

test('part with invalid JSON body: 2.0.2 crashes, fixed returns one error', async function () {
  assertCrashed(await run(REFERENCE, 'invalid-part-json'), /SyntaxError/);
  assert.match(assertSingleError(await run(FIXED, 'invalid-part-json')), /JSON/);
});
