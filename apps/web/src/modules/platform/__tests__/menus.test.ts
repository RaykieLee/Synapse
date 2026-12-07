import { describe, expect, it } from 'vitest'
import type { MenuPublic } from '@/api/generated'
import {
  buildMenuTree,
  collectDescendantIds,
  collectExpandableIds,
  collectMenuIds,
  filterMenuTree,
  flattenMenuParentOptions,
  mergeMenusSearch,
  parseMenusSearch,
} from '../menus/menu-helpers'

function menu(id: string, overrides: Partial<MenuPublic> = {}): MenuPublic {
  return {
    id,
    title: id,
    type: 'menu',
    parent_id: null,
    route_path: `/${id}`,
    route_name: null,
    component: null,
    icon: null,
    permission_code: null,
    sort: 0,
    is_visible: true,
    is_keep_alive: false,
    is_active: true,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: null,
    ...overrides,
  }
}

const sample = [
  menu('root', { type: 'directory', sort: 1 }),
  menu('users', {
    parent_id: 'root',
    sort: 2,
    permission_code: 'system:user:list',
  }),
  menu('user-create', {
    parent_id: 'users',
    type: 'button',
    sort: 3,
    permission_code: 'system:user:create',
  }),
  menu('other', { type: 'menu', sort: 0 }),
]

describe('menu helpers', () => {
  it('builds an ordered tree from a flat list', () => {
    const tree = buildMenuTree(sample)
    expect(tree.map((node) => node.menu.id)).toEqual(['other', 'root'])
    expect(tree[1].children[0].menu.id).toBe('users')
    expect(tree[1].children[0].children[0].menu.id).toBe('user-create')
  })

  it('filters by keyword while keeping ancestors of matches', () => {
    const tree = buildMenuTree(sample)
    const filtered = filterMenuTree(tree, 'user:create')
    expect(collectMenuIds(filtered)).toEqual(['root', 'users', 'user-create'])
  })

  it('filters by type', () => {
    const tree = buildMenuTree(sample)
    const filtered = filterMenuTree(tree, '', 'button')
    expect(collectMenuIds(filtered)).toEqual(['root', 'users', 'user-create'])
    expect(filtered[0].menu.type).toBe('directory')
  })

  it('collects descendants and expandable ids', () => {
    const tree = buildMenuTree(sample)
    expect([...collectDescendantIds(tree, 'root')].sort()).toEqual([
      'user-create',
      'users',
    ])
    expect(collectExpandableIds(tree)).toEqual(['root', 'users'])
  })

  it('flattens parent options and excludes cycles', () => {
    const tree = buildMenuTree(sample)
    const excluded = new Set(['users', 'user-create'])
    const options = flattenMenuParentOptions(tree, excluded)
    expect(options.find((option) => option.id === 'users')?.disabled).toBe(true)
    expect(options.find((option) => option.id === 'root')?.disabled).toBe(false)
  })

  it('parses and merges search params', () => {
    expect(parseMenusSearch({ keyword: '  abc ', type: 'button' })).toEqual({
      keyword: 'abc',
      type: 'button',
    })
    expect(parseMenusSearch({ type: 'invalid' })).toEqual({})
    expect(
      mergeMenusSearch({ keyword: 'a', type: 'button' }, { type: undefined })
    ).toEqual({ keyword: 'a' })
  })
})
