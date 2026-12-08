// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import React from 'react';
import {FormattedMessage} from 'react-intl';

import {WithTooltip} from '@mattermost/shared/components/tooltip';

import collectorAvatar from 'images/aiplus/longxiaodu/avatar-collector.png';
import avatarEmptyDashedIcon from 'images/aiplus/longxiaodu/avatar-empty-dashed.png';
import avatarEmptyIcon from 'images/aiplus/longxiaodu/avatar-empty.png';

import LedgerPersonAvatar from './ledger_person_avatar';
import type {LedgerAvatarPerson} from './ledger_person_avatar';
import {
    isCollaboratorUnassigned,
    type LedgerCollaborator,
} from './mock_data';

import './collaborator_card.scss';

/** 叠放头像最多展示人数，超出以 +N 表示 */
const MAX_STACKED_AVATARS = 3;

function AvatarPlaceholder({
    person,
    empty,
    dashed,
    size = 32,
    stackIndex,
}: {
    person: LedgerAvatarPerson;
    empty?: boolean;
    dashed?: boolean;
    size?: number;

    /** 叠放时从左到右递增，右侧头像压在上层 */
    stackIndex?: number;
}) {
    const stackStyle = stackIndex == null ? undefined : {zIndex: stackIndex + 1};
    if (empty) {
        return (
            <span
                className='LongxiaoduLedgerRhs__avatar LongxiaoduLedgerRhs__avatar--empty'
                aria-hidden={true}
                style={{width: size, height: size, ...stackStyle}}
            >
                <img
                    className='LongxiaoduLedgerRhs__avatarImg'
                    src={dashed ? avatarEmptyDashedIcon : avatarEmptyIcon}
                    alt=''
                    width={size}
                    height={size}
                />
            </span>
        );
    }

    return (
        <LedgerPersonAvatar
            person={person}
            className='LongxiaoduLedgerRhs__avatar'
            size={size}
            style={stackStyle}
        />
    );
}

/**
 * 督办台账「协作者」卡片；状态文案直接随人员展示，避免只靠角标表达。
 */
export function CollaboratorCard({
    person,
}: {
    person: LedgerCollaborator;
}) {
    const submitted = person.submitStatus === 'submitted';
    const unassigned = isCollaboratorUnassigned(person);
    const isCollector = person.id === 'collector';
    const role = isCollector ? '归集人(事项评估)' : person.role;

    let people: LedgerAvatarPerson[];
    if (person.people?.length) {
        people = person.people;
    } else if (unassigned) {
        people = [];
    } else {
        people = [{name: person.name, avatar: null}];
    }
    const isMulti = people.length > 1;
    const className = classNames('LongxiaoduLedgerRhs__collaborator', {
        'LongxiaoduLedgerRhs__collaborator--empty': unassigned,
        'LongxiaoduLedgerRhs__collaborator--static': true,
        'LongxiaoduLedgerRhs__collaborator--multi': isMulti,
        'LongxiaoduLedgerRhs__collaborator--collector': isCollector,
    });

    const nameText = unassigned ? '-' : person.name;
    const nameEl = (
        <span className='LongxiaoduLedgerRhs__collaboratorName'>
            {nameText}
        </span>
    );

    const visiblePeople = people.slice(0, MAX_STACKED_AVATARS);
    const overflowCount = Math.max(0, people.length - MAX_STACKED_AVATARS);

    // Figma 5818:13874 — 多督办人头像与单人同为 32px
    const avatarSize = 32;
    let avatar = (
        <AvatarPlaceholder
            person={people[0] || {name: person.name}}
        />
    );
    if (isCollector && unassigned) {
        avatar = (
            <AvatarPlaceholder
                person={{...(people[0] || {name: person.name}), avatar: collectorAvatar}}
            />
        );
    } else if (unassigned) {
        avatar = (
            <AvatarPlaceholder
                person={{name: person.name}}
                empty={true}
                dashed={person.id === 'sub-transfer'}
            />
        );
    } else if (isMulti) {
        avatar = (
            <span
                className='LongxiaoduLedgerRhs__avatarStack'
                aria-hidden={true}
            >
                {visiblePeople.map((entry, index) => (
                    <AvatarPlaceholder
                        key={`${entry.mattermostUserId || entry.name}-${entry.avatar ?? 'initial'}`}
                        person={entry}
                        size={avatarSize}
                        stackIndex={index}
                    />
                ))}
                {overflowCount > 0 && (
                    <span
                        className='LongxiaoduLedgerRhs__avatar LongxiaoduLedgerRhs__avatar--more'
                        style={{
                            width: avatarSize,
                            height: avatarSize,
                            zIndex: visiblePeople.length + 1,
                        }}
                    >
                        {`+${overflowCount}`}
                    </span>
                )}
            </span>
        );
    }

    return (
        <div className={className}>
            <span
                className={classNames('LongxiaoduLedgerRhs__avatarWrap', {
                    'LongxiaoduLedgerRhs__avatarWrap--stack': isMulti,
                })}
            >
                {avatar}
            </span>
            <span className='LongxiaoduLedgerRhs__collaboratorMeta'>
                <span
                    className={classNames('LongxiaoduLedgerRhs__collaboratorRoleLine', {
                        'LongxiaoduLedgerRhs__collaboratorRoleLine--collector': isCollector,
                    })}
                >
                    {isCollector ? (
                        <>
                            {unassigned ? nameEl : (
                                <WithTooltip title={person.name}>
                                    {nameEl}
                                </WithTooltip>
                            )}
                            <span className='LongxiaoduLedgerRhs__collaboratorRole'>{role}</span>
                        </>
                    ) : (
                        <>
                            <span className='LongxiaoduLedgerRhs__collaboratorRole'>{role}</span>
                            {unassigned ? nameEl : (
                                <WithTooltip title={person.name}>
                                    {nameEl}
                                </WithTooltip>
                            )}
                        </>
                    )}
                </span>
                {!unassigned && !isCollector && (
                    <span
                        className={classNames('LongxiaoduLedgerRhs__collaboratorStatus', {
                            'LongxiaoduLedgerRhs__collaboratorStatus--submitted': submitted,
                        })}
                    >
                        <i aria-hidden={true}/>
                        {submitted ? (
                            <FormattedMessage
                                id='longxiaodu_ledger_rhs.collaborator.submitted'
                                defaultMessage='已提交'
                            />
                        ) : (
                            <FormattedMessage
                                id='longxiaodu_ledger_rhs.collaborator.pending'
                                defaultMessage='未提交'
                            />
                        )}
                    </span>
                )}
            </span>
        </div>
    );
}

export default CollaboratorCard;
