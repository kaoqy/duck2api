'use strict';

// One request-local context spans scheduler admission, proxy waits and accounting.
// In particular, do not use a process-global "last proxy" to attribute concurrent calls.
const { AsyncLocalStorage } = require('node:async_hooks');

const requests = new AsyncLocalStorage();

function runWithContext(context, task) {
  return requests.run(context, task);
}

function requestContext() {
  return requests.getStore();
}

module.exports = { runWithContext, requestContext };
