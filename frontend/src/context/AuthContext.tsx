import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { authApi, SIGNED_OUT_EVENT } from '@/api/client'
import { queryClient } from '@/lib/queryClient'
import { stopAllRuns } from '@/features/ai/runs'
import { useUIStore } from '@/store/uiStore'
import type { User } from '@/types'

interface AuthContextValue {
  user: User | null
  isLoading: boolean
  isAuthenticated: boolean
  login: (email: string, password: string) => Promise<void>
  register: (data: {
    first_name: string
    last_name: string
    email: string
    password: string
  }) => Promise<void>
  logout: () => Promise<void>
  refresh: () => Promise<void>
  updateUser: (user: User) => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  const refresh = useCallback(async () => {
    try {
      // /api/auth/me returns the user itself; login and register wrap it as { user }.
      const res = (await authApi.me()) as unknown as User | { user: User }
      setUser('user' in res ? res.user : res)
    } catch {
      setUser(null)
    }
  }, [])

  useEffect(() => {
    refresh().finally(() => setIsLoading(false))
  }, [refresh])

  // The session ended (expired or revoked): show the login page instead of failing requests.
  useEffect(() => {
    const onSignedOut = () => setUser(null)
    window.addEventListener(SIGNED_OUT_EVENT, onSignedOut)
    return () => window.removeEventListener(SIGNED_OUT_EVENT, onSignedOut)
  }, [])

  // One person's data must never show to the next person who signs in on this browser.
  const userId = user?.id ?? null
  const lastUserId = useRef<string | null>(null)
  useEffect(() => {
    if (lastUserId.current && lastUserId.current !== userId) {
      stopAllRuns()
      queryClient.clear()
      useUIStore.getState().reset()
    }
    lastUserId.current = userId
  }, [userId])

  const login = useCallback(async (email: string, password: string) => {
    const res = await authApi.login({ email, password })
    setUser(res.user)
  }, [])

  const register = useCallback(
    async (data: {
      first_name: string
      last_name: string
      email: string
      password: string
    }) => {
      const res = await authApi.register(data)
      setUser(res.user)
    },
    [],
  )

  const logout = useCallback(async () => {
    await authApi.logout()
    setUser(null)
  }, [])

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        isAuthenticated: user !== null,
        login,
        register,
        logout,
        refresh,
        updateUser: setUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}
