import { useId, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import type { WorkspaceMemberOrganization } from '@/api/generated'
import { useI18n } from '@/lib/i18n'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import {
  buildWorkspaceMemberTree,
  membershipSelectionState,
  type WorkspaceMemberBranch,
} from './workspace-member-tree'

interface MemberOrganizationPickerProps {
  organization: WorkspaceMemberOrganization
  selected: ReadonlySet<string>
  disabled: boolean
  onToggle: (userIds: string[], checked: boolean) => void
}

export function MemberOrganizationPicker({
  organization,
  selected,
  disabled,
  onToggle,
}: MemberOrganizationPickerProps) {
  const { t } = useI18n()
  const unassignedName = t('workspaces.addMember.unassigned')
  const tree = useMemo(
    () => buildWorkspaceMemberTree(organization, unassignedName),
    [organization, unassignedName]
  )
  return (
    <>
      <ul
        aria-label={t('workspaces.addMember.organization')}
        className='max-h-72 overflow-y-auto rounded-lg border p-2'
      >
        <OrganizationBranch
          branch={tree}
          isRoot
          selected={selected}
          disabled={disabled}
          onToggle={onToggle}
        />
      </ul>
      {tree.userIds.length === 0 && (
        <p className='text-sm text-muted-foreground' role='status'>
          {t('workspaces.addMember.organizationEmpty')}
        </p>
      )}
    </>
  )
}

interface OrganizationBranchProps {
  branch: WorkspaceMemberBranch
  isRoot?: boolean
  selected: ReadonlySet<string>
  disabled: boolean
  onToggle: MemberOrganizationPickerProps['onToggle']
}

function OrganizationBranch({
  branch,
  isRoot = false,
  selected,
  disabled,
  onToggle,
}: OrganizationBranchProps) {
  const { t } = useI18n()
  const [expanded, setExpanded] = useState(isRoot)
  const checkboxId = useId()
  const childrenId = useId()
  const hasChildren = branch.children.length > 0 || branch.people.length > 0
  const name = isRoot
    ? t('workspaces.addMember.organizationRoot', { name: branch.name })
    : branch.name
  return (
    <li className='min-w-0'>
      <div className='flex min-h-9 min-w-0 items-center gap-2 rounded-md pr-2 hover:bg-muted/60'>
        {hasChildren ? (
          <Button
            type='button'
            size='icon'
            variant='ghost'
            className='size-8 shrink-0'
            disabled={disabled}
            aria-expanded={expanded}
            aria-controls={childrenId}
            aria-label={t(
              expanded
                ? 'workspaces.addMember.collapseBranch'
                : 'workspaces.addMember.expandBranch',
              { name }
            )}
            onClick={() => setExpanded(!expanded)}
          >
            {expanded ? (
              <ChevronDown aria-hidden='true' />
            ) : (
              <ChevronRight aria-hidden='true' />
            )}
          </Button>
        ) : (
          <span className='w-8 shrink-0' aria-hidden='true' />
        )}
        <Checkbox
          id={checkboxId}
          checked={membershipSelectionState(branch.userIds, selected)}
          onCheckedChange={(checked) =>
            onToggle(branch.userIds, checked === true)
          }
          disabled={disabled || branch.userIds.length === 0}
        />
        <Label
          htmlFor={checkboxId}
          className='flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 py-2'
        >
          <span className='min-w-0 break-words'>{name}</span>
          <span className='shrink-0 text-xs text-muted-foreground tabular-nums'>
            {t('workspaces.addMember.branchCount', {
              count: branch.userIds.length,
            })}
          </span>
        </Label>
      </div>
      {hasChildren && (
        <ul
          id={childrenId}
          hidden={!expanded}
          className='ml-4 min-w-0 border-l pl-1 sm:ml-6'
        >
          {expanded &&
            branch.children.map((child) => (
              <OrganizationBranch
                key={child.id}
                branch={child}
                selected={selected}
                disabled={disabled}
                onToggle={onToggle}
              />
            ))}
          {expanded &&
            branch.people.map((person) => (
              <OrganizationPerson
                key={person.user_id}
                person={person}
                selected={selected.has(person.user_id)}
                disabled={disabled}
                onToggle={onToggle}
              />
            ))}
        </ul>
      )}
    </li>
  )
}

function OrganizationPerson({
  person,
  selected,
  disabled,
  onToggle,
}: {
  person: WorkspaceMemberOrganization['members'][number]
  selected: boolean
  disabled: boolean
  onToggle: MemberOrganizationPickerProps['onToggle']
}) {
  const checkboxId = useId()
  const displayName = person.full_name?.trim() || person.email
  return (
    <li className='flex min-h-9 min-w-0 items-center gap-2 rounded-md py-1 pr-2 pl-8 hover:bg-muted/60'>
      <Checkbox
        id={checkboxId}
        checked={selected}
        disabled={disabled}
        onCheckedChange={(checked) =>
          onToggle([person.user_id], checked === true)
        }
      />
      <Label
        htmlFor={checkboxId}
        className='flex min-w-0 flex-1 cursor-pointer flex-wrap items-baseline gap-x-2 gap-y-1 py-1'
      >
        <span className='break-all'>{displayName}</span>
        {displayName !== person.email && (
          <span className='text-xs break-all text-muted-foreground'>
            {person.email}
          </span>
        )}
      </Label>
    </li>
  )
}
