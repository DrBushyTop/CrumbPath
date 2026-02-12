// Minimal mock of the vscode module for unit tests.
// Only stubs the APIs that our extension currently uses at import/activation time.
const commands = {
  registerCommand: () => ({ dispose: () => {} }),
  getCommands: async () => [],
}

const window = {
  createOutputChannel: () => ({
    appendLine: () => {},
    dispose: () => {},
  }),
  showInformationMessage: () => {},
}

export { commands, window }
