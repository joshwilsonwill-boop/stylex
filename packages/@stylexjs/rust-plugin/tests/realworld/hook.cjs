/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

'use strict';

// Preloaded into builds by tests/realworld/run.cjs (NODE_OPTIONS=--require): every require of
// @stylexjs/babel-plugin's entry resolves to STYLEX_REALWORLD_SHIM instead, which the shim
// itself is exempt from. hook.mjs does the same for ES imports. Nothing on disk changes.
const Module = require('node:module');
const shim = process.env.STYLEX_REALWORLD_SHIM;
if (shim) {
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (request, parent, ...rest) {
    const found = resolve.call(this, request, parent, ...rest);
    if (/[\\/]@stylexjs[\\/]babel-plugin[\\/]lib[\\/]index\.js$/.test(found) && !(parent && parent.filename === shim)) return shim;
    return found;
  };
}
