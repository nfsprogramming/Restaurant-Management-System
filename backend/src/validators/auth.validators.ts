import { z } from 'zod';

/**
 * Login input — matches the Java contract: username + password, both trimmed
 * (Main.java handleLogin uses scanner.nextLine().trim() for both fields).
 * Unknown fields (e.g. a client-supplied "role") are stripped by Zod.
 */
export const loginSchema = z.object({
  username: z
    .string({ error: 'Username is required' })
    .trim()
    .min(1, 'Username is required')
    .max(64, 'Username must be at most 64 characters'),
  password: z
    .string({ error: 'Password is required' })
    .trim()
    .min(1, 'Password is required')
    .max(72, 'Password must be at most 72 characters (bcrypt limit)'),
});

export type LoginInput = z.infer<typeof loginSchema>;
