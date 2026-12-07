/**
 * ============================================================================
 * CLIENTE DE BANCO DE DADOS — BOLETA DE VIGILÂNCIA E CONTROLE (SANTOS)
 * ============================================================================
 * Salva e lê boletas completas no Supabase (PostgreSQL) via REST API,
 * mantendo compatibilidade com o formato de objeto da aplicação.
 */

export const DB_CONFIG = {
  // Preencha com a URL e a chave anon/publishable do seu projeto Supabase
  get url() {
    return (typeof window !== 'undefined' && window.__SUPABASE_URL__) || '';
  },
  get anonKey() {
    return (typeof window !== 'undefined' && window.__SUPABASE_ANON_KEY__) || '';
  }
};

export function isCloudDbConfigured() {
  const u = String(DB_CONFIG.url || '').trim();
  const k = String(DB_CONFIG.anonKey || '').trim();
  return Boolean(u && k && !k.endsWith('...'));
}

function getHeaders(extra = {}) {
  return {
    'Content-Type': 'application/json',
    apikey: DB_CONFIG.anonKey,
    Authorization: `Bearer ${DB_CONFIG.anonKey}`,
    ...extra
  };
}

/**
 * Grava uma boleta completa (boleta, imóvel, recipientes e amostras)
 */
export async function saveBoletaToDatabase(boletaEntry) {
  if (!isCloudDbConfigured()) {
    return { ok: false, reason: 'not_configured' };
  }

  try {
    const h = boletaEntry.header || {};
    const im = boletaEntry.imovel || {};
    const ret = boletaEntry.retorno || {};
    const recs = Array.isArray(boletaEntry.recipientes) ? boletaEntry.recipientes : [];

    // 1. Insere ou atualiza o cabeçalho da boleta
    const boletaPayload = {
      codigo_externo: boletaEntry.savedId || `boleta_${Date.now()}`,
      tipo_atividade: h.tipo || '',
      data_atividade: h.data || new Date().toISOString().slice(0, 10),
      area: h.area || '',
      municipio: h.municipio || 'Santos',
      setor_censitario: h.setorCensitario || '',
      quart: h.quart || '',
      tipo_trabalho: h.tipoTrabalho || 'Rotina',
      prog_retorno: ret.progRetorno || '',
      email_calendario: ret.emailCalendario || '',
      criado_por: boletaEntry.createdBy || 'operador-web'
    };

    const resBoleta = await fetch(
      `${DB_CONFIG.url}/rest/v1/boletas?on_conflict=codigo_externo`,
      {
        method: 'POST',
        headers: getHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' }),
        body: JSON.stringify(boletaPayload)
      }
    );

    if (!resBoleta.ok) {
      throw new Error(`Falha ao salvar boleta: ${resBoleta.status}`);
    }

    const [savedBoleta] = await resBoleta.json();
    const boletaId = savedBoleta.id;

    // Remove filhos antigos caso seja reenvio/edição do mesmo codigo_externo
    await fetch(`${DB_CONFIG.url}/rest/v1/imoveis?boleta_id=eq.${boletaId}`, {
      method: 'DELETE',
      headers: getHeaders()
    });
    await fetch(`${DB_CONFIG.url}/rest/v1/recipientes?boleta_id=eq.${boletaId}`, {
      method: 'DELETE',
      headers: getHeaders()
    });
    await fetch(`${DB_CONFIG.url}/rest/v1/amostras_larvas?boleta_id=eq.${boletaId}`, {
      method: 'DELETE',
      headers: getHeaders()
    });

    // 2. Insere o imóvel vinculado
    const imovelPayload = {
      boleta_id: boletaId,
      cad_ou_os: im.cadOuOs || '',
      endereco: im.endereco || '',
      numero: im.numero || '',
      compl: im.compl || '',
      trab: Boolean(im.trab),
      pend: im.pend || ''
    };

    const resImovel = await fetch(`${DB_CONFIG.url}/rest/v1/imoveis`, {
      method: 'POST',
      headers: getHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify(imovelPayload)
    });

    const savedImovelRows = resImovel.ok ? await resImovel.json() : [];
    const imovelId = savedImovelRows[0]?.id || null;

    // 3. Insere os recipientes e suas medidas de controle
    const recPayloads = recs.map((r, idx) => {
      const med = r.medidas || {};
      return {
        boleta_id: boletaId,
        imovel_id: imovelId,
        ordem_entrada: idx + 1,
        salvo_confirmado: Boolean(r.savedConfirmado),
        tipo_recipiente: r.tipo || '',
        exist: parseInt(String(r.exist || '0').replace(/[^\d]/g, ''), 10) || 0,
        com_agua: parseInt(String(r.comAgua || '0').replace(/[^\d]/g, ''), 10) || 0,
        com_larva: r.comLarva || '',
        med_mecanico: Boolean(med.mecanico),
        med_prod_alter: Boolean(med.prodAlter),
        med_focal: Boolean(med.focal),
        med_perifocal: Boolean(med.perifocal),
        med_nebulizacao: Boolean(med.nebulizacao)
      };
    });

    let savedRecs = [];
    if (recPayloads.length > 0) {
      const resRecs = await fetch(`${DB_CONFIG.url}/rest/v1/recipientes`, {
        method: 'POST',
        headers: getHeaders({ Prefer: 'return=representation' }),
        body: JSON.stringify(recPayloads)
      });
      if (resRecs.ok) {
        savedRecs = await resRecs.json();
      }
    }

    // 4. Insere amostras vinculadas aos recipientes e/ou amostra geral
    const samplePayloads = [];
    recs.forEach((r, idx) => {
      const am = r.amostra || {};
      const hasSample = Boolean(
        (am.codigo || '').trim() || (am.exam || '').trim() || (am.aeAeg || '').trim() || (am.aeAab || '').trim()
      );
      if (hasSample) {
        samplePayloads.push({
          boleta_id: boletaId,
          recipiente_id: savedRecs[idx]?.id || null,
          origem: `Recipiente #${idx + 1}`,
          codigo_amostra: am.codigo || '',
          exam: am.exam || '',
          ae_aeg: am.aeAeg || '',
          ae_aab: am.aeAab || ''
        });
      }
    });

    const av = boletaEntry.amostraAvulsa || {};
    if (
      (av.codigo || '').trim() ||
      (av.exam || '').trim() ||
      (av.aeAeg || '').trim() ||
      (av.aeAab || '').trim()
    ) {
      samplePayloads.push({
        boleta_id: boletaId,
        recipiente_id: null,
        origem: 'Amostra Geral',
        codigo_amostra: av.codigo || '',
        exam: av.exam || '',
        ae_aeg: av.aeAeg || '',
        ae_aab: av.aeAab || ''
      });
    }

    if (samplePayloads.length > 0) {
      await fetch(`${DB_CONFIG.url}/rest/v1/amostras_larvas`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify(samplePayloads)
      });
    }

    return { ok: true, id: boletaId };
  } catch (err) {
    return { ok: false, reason: 'error', error: err };
  }
}

/**
 * Busca todas as boletas salvas no banco para o Painel ADM e histórico
 */
export async function fetchBoletasFromDatabase() {
  if (!isCloudDbConfigured()) {
    return [];
  }

  try {
    const [bRes, iRes, rRes, aRes] = await Promise.all([
      fetch(`${DB_CONFIG.url}/rest/v1/boletas?order=criado_em.desc`, { headers: getHeaders() }),
      fetch(`${DB_CONFIG.url}/rest/v1/imoveis`, { headers: getHeaders() }),
      fetch(`${DB_CONFIG.url}/rest/v1/recipientes?order=ordem_entrada.asc`, { headers: getHeaders() }),
      fetch(`${DB_CONFIG.url}/rest/v1/amostras_larvas`, { headers: getHeaders() })
    ]);

    if (!bRes.ok) return [];

    const [boletas, imoveis, recipientes, amostras] = await Promise.all([
      bRes.json(),
      iRes.ok ? iRes.json() : [],
      rRes.ok ? rRes.json() : [],
      aRes.ok ? aRes.json() : []
    ]);

    return boletas.map((b) => {
      const im = imoveis.find((x) => x.boleta_id === b.id) || {};
      const bRecs = recipientes.filter((x) => x.boleta_id === b.id);
      const bSamples = amostras.filter((x) => x.boleta_id === b.id);
      const generalSample = bSamples.find((s) => !s.recipiente_id) || {};

      return {
        savedId: b.codigo_externo || b.id,
        savedAt: b.criado_em,
        createdBy: b.criado_por || 'banco-sql',
        header: {
          tipo: b.tipo_atividade || '',
          data: b.data_atividade || '',
          area: b.area || '',
          municipio: b.municipio || 'Santos',
          setorCensitario: b.setor_censitario || '',
          quart: b.quart || '',
          tipoTrabalho: b.tipo_trabalho || 'Rotina'
        },
        imovel: {
          cadOuOs: im.cad_ou_os || '',
          endereco: im.endereco || '',
          numero: im.numero || '',
          compl: im.compl || '',
          trab: Boolean(im.trab),
          pend: im.pend || ''
        },
        recipientes: bRecs.map((r) => {
          const linkedSample = bSamples.find((s) => s.recipiente_id === r.id) || {};
          return {
            id: r.id,
            savedConfirmado: Boolean(r.salvo_confirmado),
            tipo: r.tipo_recipiente || '',
            exist: String(r.exist ?? ''),
            comAgua: String(r.com_agua ?? ''),
            comLarva: r.com_larva || '',
            medidas: {
              mecanico: Boolean(r.med_mecanico),
              prodAlter: Boolean(r.med_prod_alter),
              focal: Boolean(r.med_focal),
              perifocal: Boolean(r.med_perifocal),
              nebulizacao: Boolean(r.med_nebulizacao)
            },
            amostraDetectada: Boolean(linkedSample.codigo_amostra || linkedSample.exam || linkedSample.ae_aeg || linkedSample.ae_aab),
            amostra: {
              codigo: linkedSample.codigo_amostra || '',
              exam: linkedSample.exam || '',
              aeAeg: linkedSample.ae_aeg || '',
              aeAab: linkedSample.ae_aab || ''
            }
          };
        }),
        amostraAvulsa: {
          codigo: generalSample.codigo_amostra || '',
          exam: generalSample.exam || '',
          aeAeg: generalSample.ae_aeg || '',
          aeAab: generalSample.ae_aab || ''
        },
        retorno: {
          progRetorno: b.prog_retorno || '',
          emailCalendario: b.email_calendario || ''
        }
      };
    });
  } catch (err) {
    return [];
  }
}
