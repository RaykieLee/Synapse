import { StrictMode } from 'react'
import ReactDOM from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider, createRouter } from '@tanstack/react-router'
import {
  ApiError,
  isSafeRedirectPath,
  registerUnauthorizedHandler,
} from '@/lib/api-client'
import { actorQueryPrefix } from '@/lib/query-keys'
import { useAuthStore } from '@/stores/auth-store'
import { useContextStore } from '@/stores/context-store'
import { DirectionProvider } from './context/direction-provider'
import { FontProvider } from './context/font-provider'
import { ThemeProvider } from './context/theme-provider'
import { routeTree } from './routeTree.gen'
import './styles/index.css'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (import.meta.env.DEV) return false
        if (failureCount >= 2) return false
        if (
          error instanceof ApiError &&
          [400, 401, 403, 404, 409, 422].includes(error.status)
        ) {
          return false
        }
        return true
      },
      refetchOnWindowFocus: import.meta.env.PROD,
      staleTime: 10 * 1000,
    },
  },
})

const router = createRouter({
  routeTree,
  context: { queryClient },
  defaultPreload: 'intent',
  defaultPreloadStaleTime: 30_000,
})

registerUnauthorizedHandler(() => {
  const actorId = useAuthStore.getState().user?.id
  useAuthStore.getState().clearSession()
  useContextStore.getState().resetContext()
  if (actorId) {
    queryClient.removeQueries({ queryKey: actorQueryPrefix(actorId) })
  }
  queryClient.clear()

  const currentHref = `${router.history.location.pathname}${router.history.location.search}`
  if (!router.history.location.pathname.startsWith('/auth/')) {
    void router.navigate({
      to: '/auth/login',
      search: {
        redirect: isSafeRedirectPath(currentHref) ? currentHref : undefined,
        reason: 'session_expired',
      },
      replace: true,
    })
  }
})

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router
  }
}

const rootElement = document.getElementById('root')!
if (!rootElement.innerHTML) {
  const root = ReactDOM.createRoot(rootElement)
  root.render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <FontProvider>
            <DirectionProvider>
              <RouterProvider router={router} />
            </DirectionProvider>
          </FontProvider>
        </ThemeProvider>
      </QueryClientProvider>
    </StrictMode>,
  )
}
