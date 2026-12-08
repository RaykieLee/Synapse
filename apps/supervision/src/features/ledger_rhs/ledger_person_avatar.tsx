// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import React, {useEffect, useState} from 'react';

import {getDefaultAvatarColor, getDefaultAvatarInitial, getUserIdFromProfileImageUrl, isGeneratedProfileImage} from 'utils/default_avatar';

import type {LedgerCollaboratorPerson} from './mock_data';

export type LedgerAvatarPerson = LedgerCollaboratorPerson;

type Props = {
    person: LedgerAvatarPerson;
    className: string;
    size?: number;
    style?: React.CSSProperties;
};

export default function LedgerPersonAvatar({person, className, size = 32, style}: Props) {
    const avatarSrc = person.avatar?.trim() || '';
    const [imageFailed, setImageFailed] = useState(false);

    useEffect(() => {
        setImageFailed(false);
    }, [avatarSrc, person.mattermostUserId, person.mattermostLastPictureUpdate]);

    const showPhoto = Boolean(avatarSrc) && !imageFailed &&
        !isGeneratedProfileImage(avatarSrc, person.mattermostLastPictureUpdate ?? undefined);
    const colorSeed = person.mattermostUserId?.trim() ||
        getUserIdFromProfileImageUrl(avatarSrc) || person.name;

    return (
        <span
            className={className}
            aria-hidden={true}
            style={{
                width: size,
                height: size,
                ...style,
                ...(showPhoto ? {} : {backgroundColor: getDefaultAvatarColor(colorSeed), color: '#fff'}),
            }}
        >
            {showPhoto ? (
                <img
                    src={avatarSrc}
                    alt=''
                    aria-hidden={true}
                    width={size}
                    height={size}
                    style={{width: '100%', height: '100%', objectFit: 'cover', display: 'block'}}
                    onError={() => setImageFailed(true)}
                />
            ) : getDefaultAvatarInitial(person.name)}
        </span>
    );
}
