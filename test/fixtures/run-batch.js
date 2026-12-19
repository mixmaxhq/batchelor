'use strict';

/*
  Child process used by test/batchelor.test.js.

  Usage: node run-batch.js <path to batchelor module> <batch uri>

  Runs one batch against <batch uri> and prints a JSON summary of every
  callback invocation to stdout, then exits 0. It installs no
  'uncaughtException' handler, so an error that escapes batchelor kills the
  process with a non-zero exit code and a stack trace on stderr, exactly as it
  would in a real service.

  The main callback mimics a one-shot deferred callback: a second call throws
  "the deferred callback has already been called".
*/

var path = require('path');

var Batchelor = require(path.resolve(process.argv[2]));
var uri = process.argv[3];

var calls = [];
var partCalls = [];
var mainCalls = 0;

function serialise(value) {
  if (value instanceof Error) return { error: value.message };
  //  The extension data is an array with string keys, which JSON would drop
  if (Array.isArray(value)) return { arrayWithKeys: Object.assign({}, value) };
  return value === undefined ? { undefined: true } : value;
}

function finish() {
  process.stdout.write(JSON.stringify({ calls: calls, partCalls: partCalls }));
  process.exit(0);
}

var batch = new Batchelor({
  uri: uri,
  method: 'POST',
  auth: { bearer: 'test-token' },
  headers: { 'Content-Type': 'multipart/mixed' }
});

batch.add({ method: 'GET', path: '/items/a', requestId: 'a' });
batch.add({
  method: 'POST',
  path: '/items/b',
  requestId: 'b',
  parameters: { body: { name: 'b' } }
});
batch.add({ method: 'GET', path: '/items/c', requestId: 'c', extend: { tag: 'c-extend' } });
batch.add({
  method: 'GET',
  path: '/items/d',
  requestId: 'd',
  extend: { tag: 'd-extend' },
  callback: function (response, extendData) {
    partCalls.push({ response: response, extendData: extendData });
  }
});

batch.run(function () {
  mainCalls += 1;
  if (mainCalls > 1) throw new Error('the deferred callback has already been called');

  calls.push(Array.prototype.slice.call(arguments).map(serialise));

  //  Keep running for a while so late errors or extra callbacks show up
  setTimeout(finish, 300);
});

setTimeout(function () {
  process.stdout.write(JSON.stringify({ calls: calls, partCalls: partCalls, timedOut: true }));
  process.exit(2);
}, 5000);
