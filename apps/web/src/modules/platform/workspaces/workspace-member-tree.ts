import type {
  WorkspaceMemberOrganization,
  WorkspaceOrganizationMember,
} from '@/api/generated'

export interface WorkspaceMemberBranch {
  id: string
  name: string
  children: WorkspaceMemberBranch[]
  people: WorkspaceOrganizationMember[]
  userIds: string[]
}

export function buildWorkspaceMemberTree(
  organization: WorkspaceMemberOrganization,
  unassignedName: string
): WorkspaceMemberBranch {
  const departmentIds = new Set(
    organization.departments.map((department) => department.id)
  )
  const childrenByParent = new Map<
    string | null,
    typeof organization.departments
  >()
  const membersByDepartment = new Map<
    string | null,
    WorkspaceOrganizationMember[]
  >()
  for (const department of organization.departments) {
    const parent =
      department.parent_id && departmentIds.has(department.parent_id)
        ? department.parent_id
        : null
    const children = childrenByParent.get(parent) ?? []
    children.push(department)
    childrenByParent.set(parent, children)
  }
  for (const member of organization.members) {
    const assignments = member.department_ids.filter((id) =>
      departmentIds.has(id)
    )
    for (const id of assignments.length ? assignments : [null]) {
      const people = membersByDepartment.get(id) ?? []
      people.push(member)
      membersByDepartment.set(id, people)
    }
  }

  const visited = new Set<string>()
  function departmentBranch(
    department: (typeof organization.departments)[number]
  ): WorkspaceMemberBranch {
    visited.add(department.id)
    const children: WorkspaceMemberBranch[] = []
    for (const child of childrenByParent.get(department.id) ?? []) {
      if (!visited.has(child.id)) children.push(departmentBranch(child))
    }
    const people = membersByDepartment.get(department.id) ?? []
    const userIds = new Set(people.map((person) => person.user_id))
    for (const child of children) {
      for (const id of child.userIds) userIds.add(id)
    }
    return {
      id: department.id,
      name: department.name,
      children,
      people,
      userIds: [...userIds],
    }
  }

  const children = (childrenByParent.get(null) ?? []).map(departmentBranch)
  for (const department of organization.departments) {
    if (!visited.has(department.id)) children.push(departmentBranch(department))
  }
  const unassigned = membersByDepartment.get(null) ?? []
  if (unassigned.length)
    children.push({
      id: 'unassigned',
      name: unassignedName,
      children: [],
      people: unassigned,
      userIds: unassigned.map((person) => person.user_id),
    })
  return {
    id: 'organization',
    name: organization.name,
    children,
    people: [],
    userIds: organization.members.map((person) => person.user_id),
  }
}

export function membershipSelectionState(
  userIds: string[],
  selected: ReadonlySet<string>
) {
  let count = 0
  for (const userId of userIds) {
    if (selected.has(userId)) count += 1
  }
  if (count === 0) return false
  return count === userIds.length ? true : 'indeterminate'
}
