import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createMenu, updateMenu } from '@/modules/platform/api/menus'
import { ErrorBox } from '@/modules/platform/tenants/tenant-shared'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import type { MenuPublic } from '@/api/generated'
import { useAuthStore } from '@/stores/auth-store'
import { useI18n } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import {
  MENU_TYPES,
  type MenuTreeNode,
  type MenuType,
  collectDescendantIds,
  flattenMenuParentOptions,
  getMenusErrorMessage,
  menusQueryKey,
} from './menu-helpers'

const ROOT = '__root__'

export type MenuFormState = {
  open: boolean
  mode: 'create' | 'edit'
  menu?: MenuPublic | null
  defaultParentId?: string | null
  defaultType?: MenuType
}

export function MenuFormDialog({
  formState,
  tree,
  onOpenChange,
}: {
  formState: MenuFormState
  tree: MenuTreeNode[]
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useI18n()
  const mode = formState.mode
  return (
    <Dialog open={formState.open} onOpenChange={onOpenChange}>
      <DialogContent className='max-h-[90vh] min-w-0 overflow-y-auto sm:max-w-2xl'>
        <DialogHeader className='min-w-0'>
          <DialogTitle>
            {mode === 'create' ? t('menus.createTitle') : t('menus.editTitle')}
          </DialogTitle>
          <DialogDescription>{t('menus.desc')}</DialogDescription>
        </DialogHeader>
        {formState.open && (
          <MenuFormBody
            key={`${mode}-${formState.menu?.id ?? 'new'}-${
              formState.defaultParentId ?? ROOT
            }-${formState.defaultType ?? ''}`}
            formState={formState}
            tree={tree}
            onClose={() => onOpenChange(false)}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function MenuFormBody({
  formState,
  tree,
  onClose,
}: {
  formState: MenuFormState
  tree: MenuTreeNode[]
  onClose: () => void
}) {
  const { t } = useI18n()
  const queryClient = useQueryClient()
  const actorId = useAuthStore((s) => s.user?.id)
  const currentTenantId = useAuthStore((s) => s.tenantId)
  const menu = formState.mode === 'edit' ? formState.menu : null

  const [title, setTitle] = useState(menu?.title ?? '')
  const [type, setType] = useState<MenuType>(
    (menu?.type as MenuType) ?? formState.defaultType ?? 'menu'
  )
  const [parentId, setParentId] = useState<string>(
    menu?.parent_id ?? formState.defaultParentId ?? ROOT
  )
  const [permissionCode, setPermissionCode] = useState(
    menu?.permission_code ?? ''
  )
  const [sort, setSort] = useState(String(menu?.sort ?? 0))
  const [routePath, setRoutePath] = useState(menu?.route_path ?? '')
  const [routeName, setRouteName] = useState(menu?.route_name ?? '')
  const [component, setComponent] = useState(menu?.component ?? '')
  const [icon, setIcon] = useState(menu?.icon ?? '')
  const [isVisible, setIsVisible] = useState(menu?.is_visible !== false)
  const [isKeepAlive, setIsKeepAlive] = useState(menu?.is_keep_alive === true)
  const [isActive, setIsActive] = useState(menu?.is_active !== false)
  const [formError, setFormError] = useState<string | null>(null)

  const excludedIds = useMemo(
    () =>
      menu
        ? new Set([menu.id, ...collectDescendantIds(tree, menu.id)])
        : new Set<string>(),
    [tree, menu]
  )
  const parentOptions = useMemo(
    () => flattenMenuParentOptions(tree, excludedIds),
    [tree, excludedIds]
  )
  const currentParentMissing =
    parentId !== ROOT && !parentOptions.some((option) => option.id === parentId)

  const saveMutation = useMutation({
    mutationFn: async () => {
      const normalizedSort = Number(sort)
      if (!Number.isInteger(normalizedSort)) {
        throw new Error('SORT_INVALID')
      }
      const normalizedPermission = permissionCode.trim()
      if (type === 'button' && !normalizedPermission) {
        throw new Error('PERMISSION_REQUIRED')
      }
      const base = {
        title: title.trim(),
        type,
        parent_id: parentId === ROOT ? null : parentId,
        permission_code: normalizedPermission || null,
        sort: normalizedSort,
        is_active: isActive,
      }
      const pageFields = {
        route_path: routePath.trim() || null,
        route_name: routeName.trim() || null,
        component: component.trim() || null,
        icon: icon.trim() || null,
        is_visible: isVisible,
        is_keep_alive: type === 'menu' ? isKeepAlive : false,
      }
      if (formState.mode === 'create') {
        return createMenu({
          ...base,
          ...(type === 'button'
            ? {
                route_path: null,
                route_name: null,
                component: null,
                icon: null,
                is_visible: true,
                is_keep_alive: false,
              }
            : pageFields),
        })
      }
      return updateMenu(menu!.id, {
        ...base,
        ...(type === 'button' ? {} : pageFields),
      })
    },
    onSuccess: async (saved) => {
      await queryClient.invalidateQueries({
        queryKey: menusQueryKey(actorId, currentTenantId),
      })
      await queryClient.invalidateQueries({
        queryKey: ['synapse', actorId ?? 'anonymous'],
      })
      toast.success(
        formState.mode === 'create'
          ? t('menus.createdToast', { name: saved.title })
          : t('menus.updatedToast', { name: saved.title })
      )
      onClose()
    },
    onError: (error) => {
      setFormError(
        error instanceof Error && error.message === 'PERMISSION_REQUIRED'
          ? t('menus.form.permissionPlaceholder')
          : error instanceof Error && error.message === 'SORT_INVALID'
            ? t('menus.form.sortHint')
            : getMenusErrorMessage(error, t)
      )
    },
  })

  const showRouteFields = type !== 'button'
  const typeDescription = t(`menus.form.typeDesc.${type}`)

  return (
    <form
      className='min-w-0 space-y-4'
      onSubmit={(event) => {
        event.preventDefault()
        setFormError(null)
        saveMutation.mutate()
      }}
    >
      {formError && <ErrorBox message={formError} />}

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label htmlFor='menu-title'>{t('menus.form.title')} *</Label>
          <Input
            id='menu-title'
            required
            maxLength={100}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>
        <div className='space-y-1.5'>
          <Label>{t('menus.form.type')}</Label>
          <Select
            value={type}
            onValueChange={(value) => setType(value as MenuType)}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {MENU_TYPES.map((menuType) => (
                <SelectItem key={menuType} value={menuType}>
                  {t(`menus.type.${menuType}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className='text-xs text-muted-foreground'>{typeDescription}</p>
        </div>
      </div>

      <div className='grid gap-4 sm:grid-cols-2'>
        <div className='space-y-1.5'>
          <Label>{t('menus.form.parent')}</Label>
          <Select value={parentId} onValueChange={setParentId}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent className='max-h-64'>
              <SelectItem value={ROOT}>{t('menus.form.parentRoot')}</SelectItem>
              {currentParentMissing && (
                <SelectItem value={parentId}>
                  {t('menus.unsavedRoot')}
                </SelectItem>
              )}
              {parentOptions.map((option) => (
                <SelectItem
                  key={option.id}
                  value={option.id}
                  disabled={option.disabled}
                >
                  <span
                    className='inline-block'
                    style={{
                      paddingInlineStart: `${Math.min(option.depth, 6) * 12}px`,
                    }}
                  >
                    {t(option.label)}
                  </span>
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className='space-y-1.5'>
          <Label htmlFor='menu-sort'>{t('menus.form.sort')}</Label>
          <Input
            id='menu-sort'
            type='number'
            value={sort}
            onChange={(event) => setSort(event.target.value)}
          />
          <p className='text-xs text-muted-foreground'>
            {t('menus.form.sortHint')}
          </p>
        </div>
      </div>

      <div className='space-y-1.5'>
        <Label htmlFor='menu-permission'>
          {t('menus.form.permissionCode')}
          {type === 'button' ? ' *' : ''}
        </Label>
        <Input
          id='menu-permission'
          required={type === 'button'}
          maxLength={100}
          className='font-mono'
          placeholder={t('menus.form.permissionPlaceholder')}
          value={permissionCode}
          onChange={(event) => setPermissionCode(event.target.value)}
        />
        {type === 'button' && (
          <p className='text-xs text-muted-foreground'>
            {t('menus.form.buttonOnlyHint')}
          </p>
        )}
      </div>

      {showRouteFields && (
        <>
          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='menu-route-path'>
                {t('menus.form.routePath')}
              </Label>
              <Input
                id='menu-route-path'
                className='font-mono'
                maxLength={255}
                placeholder={t('menus.form.routePathPlaceholder')}
                value={routePath}
                onChange={(event) => setRoutePath(event.target.value)}
              />
            </div>
            <div className='space-y-1.5'>
              <Label htmlFor='menu-route-name'>
                {t('menus.form.routeName')}
              </Label>
              <Input
                id='menu-route-name'
                className='font-mono'
                maxLength={100}
                value={routeName}
                onChange={(event) => setRouteName(event.target.value)}
              />
            </div>
          </div>
          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='space-y-1.5'>
              <Label htmlFor='menu-icon'>{t('menus.form.icon')}</Label>
              <Input
                id='menu-icon'
                maxLength={100}
                placeholder={t('menus.form.iconPlaceholder')}
                value={icon}
                onChange={(event) => setIcon(event.target.value)}
              />
            </div>
            {type === 'menu' && (
              <div className='space-y-1.5'>
                <Label htmlFor='menu-component'>
                  {t('menus.form.component')}
                </Label>
                <Input
                  id='menu-component'
                  className='font-mono'
                  maxLength={255}
                  value={component}
                  onChange={(event) => setComponent(event.target.value)}
                />
              </div>
            )}
          </div>
        </>
      )}

      <div className='grid gap-2 sm:grid-cols-2'>
        <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
          <Label htmlFor='menu-active' className='text-sm font-normal'>
            {t('menus.form.isActive')}
          </Label>
          <Switch
            id='menu-active'
            checked={isActive}
            onCheckedChange={setIsActive}
          />
        </div>
        {showRouteFields && (
          <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
            <Label htmlFor='menu-visible' className='text-sm font-normal'>
              {t('menus.form.isVisible')}
            </Label>
            <Switch
              id='menu-visible'
              checked={isVisible}
              onCheckedChange={setIsVisible}
            />
          </div>
        )}
        {type === 'menu' && (
          <div className='flex items-center justify-between gap-3 rounded-lg border px-3 py-2'>
            <Label htmlFor='menu-keep-alive' className='text-sm font-normal'>
              {t('menus.form.isKeepAlive')}
            </Label>
            <Switch
              id='menu-keep-alive'
              checked={isKeepAlive}
              onCheckedChange={setIsKeepAlive}
            />
          </div>
        )}
      </div>
      <p className='text-xs text-muted-foreground'>
        {t('menus.form.isActiveHint')}
      </p>

      <DialogFooter>
        <Button type='button' variant='outline' onClick={onClose}>
          {t('common.cancel')}
        </Button>
        <Button type='submit' disabled={saveMutation.isPending}>
          {saveMutation.isPending && (
            <Loader2
              className='me-1.5 size-4 animate-spin'
              aria-hidden='true'
            />
          )}
          {t('common.save')}
        </Button>
      </DialogFooter>
    </form>
  )
}
