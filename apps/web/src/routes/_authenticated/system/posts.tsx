import { createFileRoute } from '@tanstack/react-router'
import { PostsPage } from '@/modules/platform/rbac/posts-page'
import { parsePostsSearch } from '@/modules/platform/rbac/rbac-helpers'

export const Route = createFileRoute('/_authenticated/system/posts')({
  validateSearch: parsePostsSearch,
  component: SystemPostsRoute,
})

function SystemPostsRoute() {
  const search = Route.useSearch()
  return <PostsPage search={search} />
}
