export type Role = 'player' | 'admin';

/** The signed-in user, as the server sees them. */
export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
  /** The owner (OWNER_EMAIL) manages users, and is always an admin. */
  isOwner: boolean;
  /** Admins can create tables. */
  isAdmin: boolean;
}
