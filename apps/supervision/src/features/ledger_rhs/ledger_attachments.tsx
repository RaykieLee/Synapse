// Copyright (c) 2015-present Mattermost, Inc. All Rights Reserved.
// See LICENSE.txt for license information.

import classNames from 'classnames';
import React, {useCallback, useEffect, useRef, useState} from 'react';
import {FormattedMessage, useIntl} from 'react-intl';

import {fetchLedgerAttachmentDownloadUrl, uploadLedgerAttachment} from 'client/supervision_teable_client';
import chevronIcon from 'images/aiplus/longxiaodu/figma142/chevron.svg';
import modalCloseIcon from 'images/aiplus/longxiaodu/figma142/modal-close.svg';
import fileSevenZIcon from 'images/aiplus/longxiaodu/figma180/file-7z.svg';
import fileCsvIcon from 'images/aiplus/longxiaodu/figma180/file-csv.svg';
import fileExcelIcon from 'images/aiplus/longxiaodu/figma180/file-excel.svg';
import fileGifIcon from 'images/aiplus/longxiaodu/figma180/file-gif.svg';
import fileHtmlIcon from 'images/aiplus/longxiaodu/figma180/file-html.svg';
import fileImageIcon from 'images/aiplus/longxiaodu/figma180/file-image.svg';
import fileMdIcon from 'images/aiplus/longxiaodu/figma180/file-md.svg';
import fileOtherIcon from 'images/aiplus/longxiaodu/figma180/file-other.svg';
import filePdfIcon from 'images/aiplus/longxiaodu/figma180/file-pdf.svg';
import filePptIcon from 'images/aiplus/longxiaodu/figma180/file-ppt.svg';
import fileRarIcon from 'images/aiplus/longxiaodu/figma180/file-rar.svg';
import fileSvgIcon from 'images/aiplus/longxiaodu/figma180/file-svg.svg';
import fileTxtIcon from 'images/aiplus/longxiaodu/figma180/file-txt.svg';
import fileWordIcon from 'images/aiplus/longxiaodu/figma180/file-word.svg';
import fileZipIcon from 'images/aiplus/longxiaodu/figma180/file-zip.svg';
import retryIcon from 'images/aiplus/longxiaodu/figma180/retry.svg';

import type {LedgerAttachmentItem} from './mock_data';

import './ledger_attachments.scss';

type AttachmentStatus = 'queued' | 'uploading' | 'success' | 'failed';

export type LedgerAttachmentWorkItem = {
    key: string;
    fileId?: string;
    fileName: string;
    status: AttachmentStatus;
    percent: number;
};

type InternalItem = LedgerAttachmentWorkItem & {
    mimeType: string;
    sizeBytes: number;
    uploadedBytes: number;
    file: File | null;
    sha256?: string;
    draftSaved: boolean;
};

type Banner =
    | {type: 'count'; current: number; remaining: number}
    | {type: 'size'; fileName: string}
    | {type: 'type'; fileName: string}
    | {type: 'name'; fileName: string}
    | {type: 'serverSize'; fileName: string};
type ConfirmTarget = {mode: 'cancel' | 'delete'; key: string};

type Props = {
    userId: string;
    recordId: string;
    editable: boolean;
    initialAttachments: LedgerAttachmentItem[];
    initialDraftAttachments: LedgerAttachmentItem[];
    serverAttachments?: LedgerAttachmentItem[];
    worksetVersion: string;
    saveDraftAttachments: (attachments: string[]) => Promise<boolean>;
    onWorksetChange?: (items: LedgerAttachmentWorkItem[]) => void;
    onSaveWorksetReady?: (save: (() => Promise<boolean>) | undefined) => void;
};

const MAX_COUNT = 10;
const MAX_SIZE_BYTES = 20 * 1024 * 1024;
const MAX_FILENAME_CJK_CHARS = 30;
const MAX_FILENAME_BODY_CHARS = 150;
const MAX_FILENAME_BYTES = 240;
const FILENAME_PREFIX_CHARS = 6;
const FILENAME_SUFFIX_CHARS = 5;
const FILENAME_MIN_HIDDEN_CHARS = 3;
const CJK_CHAR_PATTERN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;

export function attachmentFileIcon(fileName: string): string {
    const extension = (fileName.split('.').pop() || '').toLowerCase();
    switch (extension) {
    case 'doc':
    case 'docx':
        return fileWordIcon;
    case 'xls':
    case 'xlsx':
        return fileExcelIcon;
    case 'ppt':
    case 'pptx':
        return filePptIcon;
    case 'pdf':
        return filePdfIcon;
    case 'md':
        return fileMdIcon;
    case 'txt':
        return fileTxtIcon;
    case 'csv':
        return fileCsvIcon;
    case 'html':
        return fileHtmlIcon;
    case 'svg':
        return fileSvgIcon;
    case 'jpg':
    case 'jpeg':
    case 'png':
    case 'bmp':
    case 'webp':
        return fileImageIcon;
    case 'gif':
        return fileGifIcon;
    case 'zip':
        return fileZipIcon;
    case 'rar':
        return fileRarIcon;
    case '7z':
        return fileSevenZIcon;
    default:
        return fileOtherIcon;
    }
}

export function formatAttachmentBytes(bytes: number): string {
    if (bytes < 1024) {
        return `${bytes} B`;
    }
    if (bytes < 1024 * 1024) {
        return `${Math.round(bytes / 1024)} KB`;
    }
    return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function splitFileName(fileName: string): {body: string; extension: string} {
    const extensionIndex = fileName.lastIndexOf('.');
    if (extensionIndex <= 0) {
        return {body: fileName, extension: ''};
    }
    return {
        body: fileName.slice(0, extensionIndex),
        extension: fileName.slice(extensionIndex),
    };
}

function isFileNameTooLong(fileName: string): boolean {
    const {body} = splitFileName(fileName);
    const bodyChars = Array.from(body);
    const cjkCount = bodyChars.filter((char) => CJK_CHAR_PATTERN.test(char)).length;
    return cjkCount > MAX_FILENAME_CJK_CHARS ||
        bodyChars.length > MAX_FILENAME_BODY_CHARS ||
        new Blob([fileName]).size > MAX_FILENAME_BYTES;
}

export function shortenFileName(fileName: string): string {
    const {body, extension} = splitFileName(fileName);
    const bodyChars = Array.from(body);
    if (bodyChars.length <= FILENAME_PREFIX_CHARS + FILENAME_SUFFIX_CHARS + FILENAME_MIN_HIDDEN_CHARS) {
        return fileName;
    }
    return `${bodyChars.slice(0, FILENAME_PREFIX_CHARS).join('')}...${bodyChars.slice(-FILENAME_SUFFIX_CHARS).join('')}${extension}`;
}

function readFileAsArrayBuffer(file: File): Promise<ArrayBuffer> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(file);
    });
}

async function fileSha256(file: File): Promise<string | undefined> {
    try {
        const content = new Uint8Array(await readFileAsArrayBuffer(file));
        const digest = await globalThis.crypto.subtle.digest('SHA-256', content);
        return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    } catch {
        // Hash failure only disables dedupe; the file still follows the normal upload path.
        return undefined;
    }
}

function toInitialItems(source: LedgerAttachmentItem[]): InternalItem[] {
    return source.map((item, index) => ({
        key: `initial-${item.fileId}-${index}`,
        fileId: item.fileId,
        fileName: item.fileName,
        mimeType: item.mimeType,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        uploadedBytes: item.sizeBytes,
        status: 'success' as AttachmentStatus,
        percent: 100,
        file: null,
        draftSaved: true,
    }));
}

function initialSource(props: Props): LedgerAttachmentItem[] {
    if (props.serverAttachments !== undefined) {
        return props.serverAttachments;
    }
    return props.initialDraftAttachments.length > 0 ? props.initialDraftAttachments : props.initialAttachments;
}

function readWorkset(key: string): LedgerAttachmentItem[] | undefined {
    try {
        const cached = localStorage.getItem(key);
        if (cached === null) {
            return undefined;
        }
        const items = JSON.parse(cached);
        return Array.isArray(items) && items.every((item) =>
            item && typeof item.fileId === 'string' && typeof item.fileName === 'string' &&
            typeof item.mimeType === 'string' && Number.isFinite(item.sizeBytes) && Number.isFinite(item.sort),
        ) ? items : undefined;
    } catch {
        return undefined;
    }
}

export default function LedgerAttachmentPanel(props: Props) {
    const {formatMessage} = useIntl();
    const {
        userId,
        recordId,
        editable,
        serverAttachments,
        worksetVersion,
    } = props;

    const worksetKey = `supervision-attachment-workset:${userId}:${recordId}:${worksetVersion}`;
    const [items, setItems] = useState<InternalItem[]>(() => toInitialItems(readWorkset(worksetKey) ?? initialSource(props)));
    const [banner, setBanner] = useState<Banner | null>(null);
    const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget | null>(null);
    const [collapsed, setCollapsed] = useState(false);
    const [downloadUrls, setDownloadUrls] = useState<Record<string, string>>({});

    const itemsRef = useRef(items);
    const touchedRef = useRef(readWorkset(worksetKey) !== undefined);
    const keySeqRef = useRef(0);
    const processingRef = useRef(false);
    const pendingPersistRef = useRef<Promise<void>>(Promise.resolve());
    const controllersRef = useRef(new Map<string, AbortController>());
    const cancelledKeysRef = useRef(new Set<string>());
    const inputRef = useRef<HTMLInputElement>(null);
    const onWorksetChangeRef = useRef(props.onWorksetChange);
    const saveDraftAttachmentsRef = useRef(props.saveDraftAttachments);
    onWorksetChangeRef.current = props.onWorksetChange;
    saveDraftAttachmentsRef.current = props.saveDraftAttachments;

    const setItemsAndSync = useCallback((next: InternalItem[]) => {
        itemsRef.current = next;
        setItems(next);
    }, []);

    const updateItem = useCallback((key: string, patch: Partial<InternalItem>) => {
        setItemsAndSync(itemsRef.current.map((item) => (item.key === key ? {...item, ...patch} : item)));
    }, [setItemsAndSync]);

    const removeItem = useCallback((key: string) => {
        setItemsAndSync(itemsRef.current.filter((item) => item.key !== key));
    }, [setItemsAndSync]);

    const persistedFileIds = useCallback((): string[] => {
        return itemsRef.current.
            filter((item) => Boolean(item.fileId)).
            map((item) => item.fileId as string);
    }, []);

    const persistWorkset = useCallback(async (): Promise<boolean> => {
        const saving = pendingPersistRef.current.then(async () => {
            const fileIds = persistedFileIds();
            try {
                localStorage.setItem(worksetKey, JSON.stringify(itemsRef.current.filter((item) => item.fileId).map((item) => ({
                    fileId: item.fileId,
                    fileName: item.fileName,
                    mimeType: item.mimeType,
                    sizeBytes: item.sizeBytes,
                    sha256: item.sha256,
                    sort: fileIds.indexOf(item.fileId as string) + 1,
                }))));
            } catch {
                // Keep the visible workset even when browser storage is unavailable.
            }
            const saved = await saveDraftAttachmentsRef.current(fileIds);
            if (saved) {
                try {
                    localStorage.removeItem(worksetKey);
                } catch {
                    // The server workset is already saved.
                }
                setItemsAndSync(itemsRef.current.map((item) => ({
                    ...item,
                    draftSaved: !item.fileId || fileIds.includes(item.fileId),
                })));
            }
            return saved;
        });
        pendingPersistRef.current = saving.then(() => undefined).catch(() => undefined);
        return saving.catch(() => false);
    }, [persistedFileIds, setItemsAndSync, worksetKey]);

    const saveWorkset = useCallback(() => {
        if (!itemsRef.current.every((item) => item.status === 'success')) {
            return Promise.resolve(false);
        }
        return persistWorkset();
    }, [persistWorkset]);

    const processQueue = useCallback(async () => {
        if (processingRef.current) {
            return;
        }
        processingRef.current = true;
        try {
            for (;;) {
                const next = itemsRef.current.find((item) => item.status === 'queued');
                if (!next) {
                    break;
                }
                updateItem(next.key, {status: 'uploading', percent: 0});
                const controller = new AbortController();
                controllersRef.current.set(next.key, controller);
                try {
                    // eslint-disable-next-line no-await-in-loop
                    const result = await uploadLedgerAttachment(
                        next.file as File,
                        (percent) => updateItem(next.key, {percent}),
                        controller.signal,
                    );
                    updateItem(next.key, {
                        status: 'success',
                        percent: 100,
                        fileId: result.fileId,
                        uploadedBytes: next.sizeBytes,
                        draftSaved: false,
                    });
                    persistWorkset();
                } catch (error) {
                    if (cancelledKeysRef.current.delete(next.key)) {
                        removeItem(next.key);
                    } else if ((error as {code?: string}).code === '20002') {
                        removeItem(next.key);
                        setBanner({type: 'serverSize', fileName: next.fileName});
                    } else if ((error as {code?: string}).code === '20003') {
                        removeItem(next.key);
                        setBanner({type: 'type', fileName: next.fileName});
                    } else {
                        updateItem(next.key, {status: 'failed'});
                    }
                } finally {
                    controllersRef.current.delete(next.key);
                }
            }
        } finally {
            processingRef.current = false;
        }
    }, [persistWorkset, removeItem, updateItem]);

    useEffect(() => {
        onWorksetChangeRef.current?.(items.map((item) => ({
            key: item.key,
            fileId: item.fileId,
            fileName: item.fileName,
            status: item.status,
            percent: item.percent,
        })));
    }, [items]);

    useEffect(() => {
        props.onSaveWorksetReady?.(saveWorkset);
        return () => props.onSaveWorksetReady?.(undefined);
    }, [props.onSaveWorksetReady, saveWorkset]);

    // draft/get resolves after mount and is authoritative until the user edits the workset.
    useEffect(() => {
        if (serverAttachments === undefined || touchedRef.current) {
            return;
        }
        setItemsAndSync(toInitialItems(serverAttachments));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [serverAttachments]);

    const openFilePicker = useCallback(() => {
        if (!editable) {
            return;
        }
        if (itemsRef.current.length >= MAX_COUNT) {
            setBanner({type: 'count', current: itemsRef.current.length, remaining: 0});
            return;
        }
        inputRef.current?.click();
    }, [editable]);

    const handleFilesSelected = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = '';
        if (files.length === 0) {
            return;
        }
        const oversized = files.find((file) => file.size > MAX_SIZE_BYTES);
        if (oversized) {
            setBanner({type: 'size', fileName: oversized.name});
            return;
        }
        const overlongName = files.find((file) => isFileNameTooLong(file.name));
        if (overlongName) {
            setBanner({type: 'name', fileName: overlongName.name});
            return;
        }

        const candidates = await Promise.all(files.map(async (file) => ({
            file,
            sha256: await fileSha256(file),
        })));
        const knownFiles = new Set(itemsRef.current.
            filter((item) => Boolean(item.sha256)).
            map((item) => item.fileName + '::' + item.sha256));
        const unique = candidates.filter(({file, sha256}) => {
            const key = sha256 ? file.name + '::' + sha256 : '';
            if (!key) {
                return true;
            }
            if (knownFiles.has(key)) {
                return false;
            }
            knownFiles.add(key);
            return true;
        });
        if (unique.length === 0) {
            return;
        }
        const remaining = MAX_COUNT - itemsRef.current.length;
        if (unique.length > remaining) {
            setBanner({type: 'count', current: itemsRef.current.length, remaining});
            return;
        }
        touchedRef.current = true;
        const nextItems = unique.map(({file, sha256}): InternalItem => ({
            key: `file-${++keySeqRef.current}`,
            fileName: file.name,
            mimeType: file.type || 'application/octet-stream',
            sizeBytes: file.size,
            uploadedBytes: 0,
            status: 'queued',
            percent: 0,
            file,
            sha256,
            draftSaved: false,
        }));
        setItemsAndSync([...itemsRef.current, ...nextItems]);
        processQueue();
    }, [processQueue, setItemsAndSync]);

    const requestCancel = useCallback((key: string) => {
        setConfirmTarget({mode: 'cancel', key});
    }, []);

    const requestDelete = useCallback((key: string) => {
        setConfirmTarget({mode: 'delete', key});
    }, []);

    const handleConfirm = useCallback(() => {
        if (!confirmTarget) {
            return;
        }
        const {mode, key} = confirmTarget;
        setConfirmTarget(null);
        touchedRef.current = true;
        if (mode === 'cancel') {
            const controller = controllersRef.current.get(key);
            if (controller) {
                cancelledKeysRef.current.add(key);
                controller.abort();
            } else {
                removeItem(key);
            }
            return;
        }
        removeItem(key);
        persistWorkset();
    }, [confirmTarget, persistWorkset, removeItem]);

    const handleRetry = useCallback((key: string) => {
        touchedRef.current = true;
        updateItem(key, {status: 'queued', percent: 0});
        processQueue();
    }, [processQueue, updateItem]);

    const handleDownload = useCallback(async (item: InternalItem) => {
        if (!item.fileId || downloadUrls[item.key]) {
            return;
        }
        if (!item.draftSaved && !(await persistWorkset())) {
            return;
        }
        try {
            const result = await fetchLedgerAttachmentDownloadUrl(recordId, item.fileId);
            setDownloadUrls((prev) => ({...prev, [item.key]: result.downloadUrl}));

            const link = document.createElement('a');
            link.href = result.downloadUrl;
            link.download = item.fileName;
            document.body.appendChild(link);
            link.click();
            link.remove();
        } catch {
            // A later click can retry the short-lived URL request.
        }
    }, [downloadUrls, persistWorkset, recordId]);

    const failedCount = items.filter((item) => item.status === 'failed').length;
    const confirmItem = confirmTarget ? items.find((item) => item.key === confirmTarget.key) : undefined;

    return (
        <section
            className='LongxiaoduLedgerRhs__attachments'
            aria-label={formatMessage({id: 'longxiaodu_ledger_rhs.attachments.aria', defaultMessage: '附件'})}
        >
            <div className='LongxiaoduLedgerRhs__attachmentsHeader'>
                <button
                    type='button'
                    className={classNames('LongxiaoduLedgerRhs__attachmentsToggle', {
                        'LongxiaoduLedgerRhs__attachmentsToggle--collapsed': collapsed,
                    })}
                    aria-expanded={!collapsed}
                    aria-label={collapsed ? formatMessage({id: 'longxiaodu_ledger_rhs.attachments.expand', defaultMessage: '展开附件'}) : formatMessage({id: 'longxiaodu_ledger_rhs.attachments.collapse', defaultMessage: '收起附件'})}
                    onClick={() => setCollapsed((value) => !value)}
                >
                    <img
                        src={chevronIcon}
                        alt=''
                        width={16}
                        height={16}
                    />
                </button>
                <span className='LongxiaoduLedgerRhs__attachmentsCount'>
                    <FormattedMessage
                        id='longxiaodu_ledger_rhs.attachments.count'
                        defaultMessage='附件({current}/{max})'
                        values={{current: items.length, max: MAX_COUNT}}
                    />
                </span>
                <span className='LongxiaoduLedgerRhs__attachmentsHint'>
                    <FormattedMessage
                        id='longxiaodu_ledger_rhs.attachments.hint'
                        defaultMessage='单个附件≦20MB'
                    />
                </span>
                {failedCount > 0 && (
                    <span className='LongxiaoduLedgerRhs__attachmentsFailureSummary'>
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.attachments.failure_summary'
                            defaultMessage='{count}个上传失败'
                            values={{count: failedCount}}
                        />
                    </span>
                )}
                {editable && (
                    <button
                        type='button'
                        className='LongxiaoduLedgerRhs__uploadButton'
                        onClick={openFilePicker}
                    >
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.attachments.upload'
                            defaultMessage='上传附件'
                        />
                    </button>
                )}
            </div>

            {banner && !collapsed && (
                <div className='LongxiaoduLedgerRhs__limitBanner'>
                    {banner.type === 'count' && (
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.attachments.count_banner'
                            defaultMessage='最多上传{max}个附件，当前已有{current}个，还可添加{remaining}个。本次选择未添加，请重新选择。'
                            values={{max: MAX_COUNT, current: banner.current, remaining: banner.remaining}}
                        />
                    )}
                    {banner.type === 'size' && (
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.attachments.size_banner'
                            defaultMessage='{fileName}：超过20 MB限制。本次选择未添加，请重新选择。'
                            values={{fileName: banner.fileName}}
                        />
                    )}
                    {banner.type === 'type' && (
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.attachments.type_banner'
                            defaultMessage='{fileName}：不支持该文件类型。本次选择未添加，请重新选择。'
                            values={{fileName: banner.fileName}}
                        />
                    )}
                    {banner.type === 'name' && (
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.attachments.name_banner'
                            defaultMessage='{fileName}文件名过长，请缩短后重新上传。'
                            values={{fileName: shortenFileName(banner.fileName)}}
                        />
                    )}
                    {banner.type === 'serverSize' && (
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.attachments.server_size_banner'
                            defaultMessage='{fileName}：文件大小超过服务限制。本次选择未添加，请重新选择。'
                            values={{fileName: banner.fileName}}
                        />
                    )}
                    <button
                        type='button'
                        className='LongxiaoduLedgerRhs__limitBannerClose'
                        aria-label={formatMessage({id: 'longxiaodu_ledger_rhs.confirm.close', defaultMessage: '关闭'})}
                        onClick={() => setBanner(null)}
                    >
                        <img
                            src={modalCloseIcon}
                            alt=''
                            width={16}
                            height={16}
                        />
                    </button>
                </div>
            )}

            {!collapsed && (
                <div className='LongxiaoduLedgerRhs__attachmentList'>
                    {items.map((item) => (
                        <div
                            key={item.key}
                            className={classNames('LongxiaoduLedgerRhs__attachmentRow', {
                                'LongxiaoduLedgerRhs__attachmentRow--editable': editable,
                            })}
                        >
                            <img
                                className='LongxiaoduLedgerRhs__attachmentIcon'
                                src={attachmentFileIcon(item.fileName)}
                                alt=''
                                width={24}
                                height={24}
                            />
                            <div className='LongxiaoduLedgerRhs__attachmentMeta'>
                                <span
                                    className='LongxiaoduLedgerRhs__attachmentName'
                                    title={item.fileName}
                                >
                                    {shortenFileName(item.fileName)}
                                </span>
                                <span className='LongxiaoduLedgerRhs__attachmentSize'>
                                    {item.status === 'success' ? formatAttachmentBytes(item.sizeBytes) : `${formatAttachmentBytes(item.uploadedBytes)}/${formatAttachmentBytes(item.sizeBytes)}`}
                                </span>
                            </div>
                            <div className='LongxiaoduLedgerRhs__attachmentActions'>
                                {item.status === 'success' && (
                                    <>
                                        <a
                                            className='LongxiaoduLedgerRhs__attachmentAction'
                                            href={downloadUrls[item.key]}
                                            download={item.fileName}
                                            onClick={(event) => {
                                                if (!downloadUrls[item.key]) {
                                                    event.preventDefault();
                                                    handleDownload(item);
                                                }
                                            }}
                                        >
                                            <FormattedMessage
                                                id='longxiaodu_ledger_rhs.attachments.download'
                                                defaultMessage='下载'
                                            />
                                        </a>
                                        {editable && (
                                            <button
                                                type='button'
                                                className='LongxiaoduLedgerRhs__attachmentAction LongxiaoduLedgerRhs__attachmentAction--danger'
                                                onClick={() => requestDelete(item.key)}
                                            >
                                                <FormattedMessage
                                                    id='longxiaodu_ledger_rhs.attachments.delete'
                                                    defaultMessage='删除'
                                                />
                                            </button>
                                        )}
                                    </>
                                )}
                                {(item.status === 'uploading' || item.status === 'queued') && editable && (
                                    <div className='LongxiaoduLedgerRhs__attachmentProgress'>
                                        {item.status === 'uploading' ? (
                                            <button
                                                type='button'
                                                className='LongxiaoduLedgerRhs__attachmentAction'
                                                onClick={() => requestCancel(item.key)}
                                            >
                                                <FormattedMessage
                                                    id='longxiaodu_ledger_rhs.attachments.cancel'
                                                    defaultMessage='取消'
                                                />
                                            </button>
                                        ) : (
                                            <span className='LongxiaoduLedgerRhs__attachmentPending'>
                                                <FormattedMessage
                                                    id='longxiaodu_ledger_rhs.attachments.queued'
                                                    defaultMessage='排队中...'
                                                />
                                            </span>
                                        )}
                                        <div className='LongxiaoduLedgerRhs__progressTrack'>
                                            <div
                                                className='LongxiaoduLedgerRhs__progressFill'
                                                style={{width: `${item.percent}%`}}
                                            />
                                        </div>
                                    </div>
                                )}
                                {item.status === 'failed' && editable && (
                                    <div className='LongxiaoduLedgerRhs__attachmentProgress'>
                                        <div className='LongxiaoduLedgerRhs__attachmentProgressHead'>
                                            <span className='LongxiaoduLedgerRhs__attachmentFailure'>
                                                <FormattedMessage
                                                    id='longxiaodu_ledger_rhs.attachments.failed'
                                                    defaultMessage='上传失败...'
                                                />
                                            </span>
                                            <button
                                                type='button'
                                                className='LongxiaoduLedgerRhs__retryButton'
                                                aria-label={formatMessage({id: 'longxiaodu_ledger_rhs.attachments.retry', defaultMessage: '重试'})}
                                                onClick={() => handleRetry(item.key)}
                                            >
                                                <img
                                                    src={retryIcon}
                                                    alt=''
                                                    width={10}
                                                    height={10}
                                                />
                                            </button>
                                            <button
                                                type='button'
                                                className='LongxiaoduLedgerRhs__attachmentAction LongxiaoduLedgerRhs__attachmentAction--danger LongxiaoduLedgerRhs__attachmentAction--always-visible'
                                                aria-label={formatMessage({id: 'longxiaodu_ledger_rhs.attachments.remove_failed', defaultMessage: '删除失败文件'})}
                                                onClick={() => removeItem(item.key)}
                                            >
                                                <FormattedMessage
                                                    id='longxiaodu_ledger_rhs.attachments.delete'
                                                    defaultMessage='删除'
                                                />
                                            </button>
                                        </div>
                                        <div className='LongxiaoduLedgerRhs__progressTrack LongxiaoduLedgerRhs__progressTrack--failure'>
                                            <div
                                                className='LongxiaoduLedgerRhs__progressFill'
                                                style={{width: `${item.percent}%`}}
                                            />
                                        </div>
                                    </div>
                                )}
                                {item.status !== 'success' && !editable && (
                                    <span className='LongxiaoduLedgerRhs__attachmentPending'>
                                        {item.status === 'failed' ? formatMessage({id: 'longxiaodu_ledger_rhs.attachments.failed', defaultMessage: '上传失败...'}) : formatMessage({id: 'longxiaodu_ledger_rhs.attachments.queued', defaultMessage: '排队中...'})}
                                    </span>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}

            <input
                ref={inputRef}
                type='file'
                multiple={true}
                className='LongxiaoduLedgerRhs__fileInput'
                onChange={handleFilesSelected}
            />

            {confirmTarget && confirmItem && renderAttachmentConfirm({
                mode: confirmTarget.mode,
                fileName: confirmItem.fileName,
                closeLabel: formatMessage({id: 'longxiaodu_ledger_rhs.confirm.close', defaultMessage: '关闭'}),
                onClose: () => setConfirmTarget(null),
                onConfirm: handleConfirm,
            })}
        </section>
    );
}

function renderAttachmentConfirm({mode, fileName, closeLabel, onClose, onConfirm}: {
    mode: ConfirmTarget['mode'];
    fileName: string;
    closeLabel: string;
    onClose: () => void;
    onConfirm: () => void;
}) {
    return (
        <div
            className='LongxiaoduLedgerRhs__attachmentConfirmOverlay'
            role='presentation'
            onClick={onClose}
        >
            <div
                className='LongxiaoduLedgerRhs__attachmentConfirmModal'
                role='dialog'
                aria-modal={true}
                onClick={(event) => event.stopPropagation()}
            >
                <div className='LongxiaoduLedgerRhs__attachmentConfirmHeader'>
                    <h2 className='LongxiaoduLedgerRhs__attachmentConfirmTitle'>
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.attachments.cancel_title'
                            defaultMessage='确认取消上传？'
                        />
                    </h2>
                    <button
                        type='button'
                        className='LongxiaoduLedgerRhs__attachmentConfirmClose'
                        aria-label={closeLabel}
                        onClick={onClose}
                    >
                        <img
                            src={modalCloseIcon}
                            alt=''
                            width={24}
                            height={24}
                        />
                    </button>
                </div>
                <p className='LongxiaoduLedgerRhs__attachmentConfirmBody'>
                    <FormattedMessage
                        id='longxiaodu_ledger_rhs.attachments.cancel_body'
                        defaultMessage='确认取消上传后将停止该文件上传，并从'
                    />
                    <span className='LongxiaoduLedgerRhs__attachmentDanger'>
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.attachments.cancel_body_removed'
                            defaultMessage='本次附件列表中移除'
                        />
                    </span>{'。'}
                </p>
                <div className='LongxiaoduLedgerRhs__attachmentConfirmFile'>
                    <img
                        className='LongxiaoduLedgerRhs__attachmentIcon'
                        src={attachmentFileIcon(fileName)}
                        alt=''
                        width={24}
                        height={24}
                    />
                    <span
                        className='LongxiaoduLedgerRhs__attachmentConfirmFileName'
                        title={fileName}
                    >
                        {fileName}
                    </span>
                </div>
                <div className='LongxiaoduLedgerRhs__attachmentConfirmFooter'>
                    <button
                        type='button'
                        className='LongxiaoduLedgerRhs__attachmentConfirmCancel'
                        onClick={onClose}
                    >
                        <FormattedMessage
                            id='longxiaodu_ledger_rhs.attachments.cancel'
                            defaultMessage='取消'
                        />
                    </button>
                    <button
                        type='button'
                        className='LongxiaoduLedgerRhs__attachmentConfirmOk'
                        onClick={onConfirm}
                    >
                        {mode === 'cancel' ? (
                            <FormattedMessage
                                id='longxiaodu_ledger_rhs.attachments.confirm'
                                defaultMessage='确认'
                            />
                        ) : (
                            <FormattedMessage
                                id='longxiaodu_ledger_rhs.attachments.delete'
                                defaultMessage='删除'
                            />
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}
