import { registerToolInventory } from './agent-office.mjs'

// Managed folders may already have the standalone event observer installed.
export default {
  id: 'agent-office-inventory',
  async setup(ctx) {
    const registration = await registerToolInventory(ctx, 'agent-office-inventory')
    return () => registration.dispose()
  },
}
