import type { Plugin } from 'vite';

/**
 * js-aruco2 is a script that exports by assigning to top-level `this` and loads
 * cv.js with `require`. Node runs it as CommonJS (tests), but the bundler sees
 * neither `module.exports` nor ESM exports. Wrap both files so `this` is an
 * exports object and the require becomes an import. No code is evaluated at
 * runtime from strings, so the page CSP stays strict.
 */
export function arucoCompat(): Plugin {
  return {
    name: 'js-aruco2-compat',
    enforce: 'pre',
    transform(code, id) {
      const m = /js-aruco2[\\/]src[\\/](aruco|cv)\.js$/.exec(id);
      if (!m) return null;
      const isAruco = m[1] === 'aruco';
      const body = isAruco ? code.replace("this.CV || require('./cv').CV", '__cv.CV') : code;
      if (isAruco && body === code) this.error('js-aruco2: unexpected aruco.js layout, update arucoCompat');
      return {
        code: `${isAruco ? "import __cv from './cv.js';\n" : ''}const __exports = {};\n(function () {\n${body}\n}).call(__exports);\nexport default __exports;\n`,
        map: null,
      };
    },
  };
}

