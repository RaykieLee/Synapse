import {
  buildWorkspaceMemberTree,
  membershipSelectionState,
} from '@/modules/platform/workspaces/workspace-member-tree'
import { describe, expect, it } from 'vitest'
import type { WorkspaceOrganizationMember } from '@/api/generated'

function person(
  userId: string,
  departmentIds: string[]
): WorkspaceOrganizationMember {
  return {
    user_id: userId,
    full_name: userId,
    email: `${userId}@example.com`,
    department_ids: departmentIds,
  }
}

describe('workspace member organization tree', () => {
  it('expands a company to all descendants and counts shared placements once', () => {
    const tree = buildWorkspaceMemberTree(
      {
        name: 'Organization',
        departments: [
          { id: 'company', name: 'Company', parent_id: null },
          { id: 'engineering', name: 'Engineering', parent_id: 'company' },
          { id: 'platform', name: 'Platform', parent_id: 'engineering' },
          { id: 'different', name: 'Other company', parent_id: null },
        ],
        members: [
          person('shared', ['company', 'platform']),
          person('engineer', ['engineering']),
          person('other', ['different']),
          person('unassigned', []),
        ],
      },
      'No department'
    )
    const company = tree.children[0]
    expect(new Set(company.userIds)).toEqual(new Set(['shared', 'engineer']))
    expect(
      company.children[0].children[0].people.map((member) => member.user_id)
    ).toEqual(['shared'])
    expect(tree.children[2].userIds).toEqual(['unassigned'])
    expect(tree.userIds).toHaveLength(4)
    expect(
      membershipSelectionState(tree.userIds, new Set(company.userIds))
    ).toBe('indeterminate')
    expect(
      membershipSelectionState(company.userIds, new Set(company.userIds))
    ).toBe(true)
    expect(
      membershipSelectionState(company.userIds, new Set(['engineer']))
    ).toBe('indeterminate')
    expect(membershipSelectionState(company.userIds, new Set())).toBe(false)
  })

  it('selects a complete organization regardless of the old search page size', () => {
    const tree = buildWorkspaceMemberTree(
      {
        name: 'Organization',
        departments: [],
        members: Array.from({ length: 653 }, (_, index) =>
          person(`user-${index}`, [])
        ),
      },
      'No department'
    )
    const selected = new Set(tree.userIds)
    expect(selected.size).toBe(653)
    expect(membershipSelectionState(tree.children[0].userIds, selected)).toBe(
      true
    )
    selected.delete('user-652')
    expect(membershipSelectionState(tree.userIds, selected)).toBe(
      'indeterminate'
    )
  })
})
