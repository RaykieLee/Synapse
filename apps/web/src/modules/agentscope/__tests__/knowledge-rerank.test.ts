import { describe, expect, it } from 'vitest'
import {
  buildKnowledgePayload,
  hasKnowledgeRerankConfig,
  resolveEffectiveUseRerank,
} from '../api/native-knowledge'

describe('Native knowledge base Rerank UI helpers', () => {
  it('detects whether a knowledge base has a complete Rerank configuration', () => {
    expect(
      hasKnowledgeRerankConfig({
        rerank_credential_id: null,
        rerank_model: null,
      }),
    ).toBe(false)
    expect(
      hasKnowledgeRerankConfig({
        rerank_credential_id: 'cred-1',
        rerank_model: '   ',
      }),
    ).toBe(false)
    expect(
      hasKnowledgeRerankConfig({
        rerank_credential_id: null,
        rerank_model: 'BAAI/bge-reranker-v2-m3',
      }),
    ).toBe(false)
    expect(
      hasKnowledgeRerankConfig({
        rerank_credential_id: 'cred-1',
        rerank_model: 'BAAI/bge-reranker-v2-m3',
      }),
    ).toBe(true)
  })

  it('builds create/update payloads for enabled and disabled Rerank cleanly', () => {
    expect(
      buildKnowledgePayload({
        name: 'HR Handbook',
        description: 'Company policies',
        shared: true,
        rerankEnabled: true,
        rerankCredentialId: 'cred-ws-1',
        rerankModel: ' BAAI/bge-reranker-v2-m3 ',
      }),
    ).toEqual({
      name: 'HR Handbook',
      description: 'Company policies',
      scope: 'workspace',
      rerank_credential_id: 'cred-ws-1',
      rerank_model: 'BAAI/bge-reranker-v2-m3',
    })

    expect(
      buildKnowledgePayload({
        name: 'Personal Notes',
        description: '',
        shared: false,
        rerankEnabled: false,
        rerankCredentialId: 'stale-cred',
        rerankModel: 'stale-model',
      }),
    ).toEqual({
      name: 'Personal Notes',
      description: '',
      scope: 'personal',
      rerank_credential_id: null,
      rerank_model: null,
    })
  })

  it('resolves retrieval test Rerank switch state accurately', () => {
    expect(resolveEffectiveUseRerank(false, null)).toBe(false)
    expect(resolveEffectiveUseRerank(false, true)).toBe(false)
    expect(resolveEffectiveUseRerank(true, null)).toBe(true)
    expect(resolveEffectiveUseRerank(true, false)).toBe(false)
    expect(resolveEffectiveUseRerank(true, true)).toBe(true)
  })
})
