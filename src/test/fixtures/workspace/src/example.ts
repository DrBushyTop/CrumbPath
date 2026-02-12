// Fixture TypeScript file for Navigator integration tests.
// This file contains known symbols that the Navigator can locate.

export function greetUser(name: string): string {
  return `Hello, ${name}!`
}

export class UserService {
  private users: string[] = []

  addUser(name: string): void {
    this.users.push(name)
  }

  getUsers(): string[] {
    return [...this.users]
  }
}

export const MAX_USERS = 100
