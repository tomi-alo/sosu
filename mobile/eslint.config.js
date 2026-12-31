// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require('eslint-config-expo/flat');

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*'],
  },
  {
    rules: {
      // warnings, not errors: they fire on Reanimated values and on effects that work, so they would block every commit
      'react-hooks/refs': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/set-state-in-effect': 'warn',
      // for web pages; a React Native Text shows an apostrophe as it is
      'react/no-unescaped-entities': 'off',
    },
  },
  {
    files: ['__tests__/**', 'test-utils/**'],
    languageOptions: { globals: require('globals').jest },
  },
]);
