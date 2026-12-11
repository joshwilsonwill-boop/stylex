/**
 * Copyright (c) Meta Platforms, Inc. and affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 */

// Preloaded with --import by tests/realworld/run.cjs: ES imports of @stylexjs/babel-plugin's
// entry resolve to STYLEX_REALWORLD_SHIM (see hook.cjs).
import { register } from 'node:module';

if (process.env.STYLEX_REALWORLD_SHIM) {
  const shim = new URL(`file://${process.env.STYLEX_REALWORLD_SHIM}`).href;
  const source = `export async function resolve(specifier, context, next) {
    const r = await next(specifier, context);
    if (/\\/@stylexjs\\/babel-plugin\\/lib\\/index\\.js$/.test(r.url) && context.parentURL !== ${JSON.stringify(shim)}) return { ...r, url: ${JSON.stringify(shim)}, shortCircuit: true };
    return r;
  }`;
  register(`data:text/javascript,${encodeURIComponent(source)}`, import.meta.url);
}
