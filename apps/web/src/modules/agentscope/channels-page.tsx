import { useQuery } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { channelApi } from './api/channels'

export function ChannelsPage({ workspaceId }: { workspaceId: string }) {
  const api = channelApi(workspaceId)
  const channels = useQuery({ queryKey: ['agentscope', workspaceId, 'channels'], queryFn: () => api.list({}) })
  return (
    <main className="mx-auto grid max-w-5xl gap-4 p-6">
      <header><h1 className="text-2xl font-semibold">External channels</h1><p className="text-muted-foreground">Manage signed IM integrations and routing rules.</p></header>
      {channels.isPending && <p role="status">Loading channels...</p>}
      {channels.isError && <p role="alert" className="text-destructive">Unable to load channels.</p>}
      <section className="grid gap-3">{channels.data?.items.map((channel) => (
        <article key={channel.id} className="flex items-center justify-between rounded-lg border p-4">
          <div><h2 className="font-medium">{channel.name}</h2><p className="text-sm text-muted-foreground">{channel.platform} · {channel.enabled ? 'Enabled' : 'Disabled'}</p></div>
          <Button variant="outline" disabled>Configure</Button>
        </article>
      ))}</section>
    </main>
  )
}
