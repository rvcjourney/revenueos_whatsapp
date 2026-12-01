module.exports = {
  testEnvironment: 'node',
  testMatch: ['**/tests/**/*.test.js'],
  testTimeout: 20000,
  // Exclude packaged Electron output from haste module scanning
  testPathIgnorePatterns: ['/node_modules/', '/dist/', '/dist-electron/'],
  modulePathIgnorePatterns: ['/dist-electron/'],
}
