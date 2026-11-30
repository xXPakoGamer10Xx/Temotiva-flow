import 'server-only';
import { cache } from 'react';
import { redirect } from 'next/navigation';
import type { SessionContext } from '@/domain/types';
import { auth } from './auth';
import { getDataStore } from '@/server/repositories';

/**
 * Contexto de confianza del servidor.
 *
 * Toda Server Action y todo Server Component arranca por aquí: la sesión se lee
 * con `auth()` (nunca `getSession()`, DESIGN.md §4) y se revalida contra la
 * allowlist antes de devolverla. Ningún dato de identidad llega del cliente.
 */
export const getSessionContext = cache(async function getSessionContext(): Promise<SessionContext | null> {
  const session = await auth();
  const email = session?.user?.email;
  if (!email) return null;

  // Segunda verificación contra el store: si la persona fue dada de baja
  // mientras tenía la pestaña abierta, deja de tener acceso ahora mismo.
  const profile = await getDataStore().userByEmail(email);
  if (!profile || !profile.isActive) return null;

  return {
    userId: profile.id,
    email: profile.email,
    name: profile.name,
    departments: profile.departments,
    role: profile.role,
  };
});

/** Igual que `getSessionContext`, pero redirige al login si no hay sesión válida. */
export async function requireSession(): Promise<SessionContext> {
  const session = await getSessionContext();
  if (!session) redirect('/login');
  return session;
}
