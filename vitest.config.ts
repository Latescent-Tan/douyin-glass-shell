module.exports = {
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    restoreMocks: true,
    reporters: ['default'],
  },
} satisfies import('vitest/config').ViteUserConfigExport;
