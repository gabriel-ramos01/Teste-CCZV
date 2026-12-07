-- ============================================================================
-- MODELO DE BANCO DE DADOS — BOLETA DE VIGILÂNCIA E CONTROLE (SANTOS / SP)
-- Compatível com PostgreSQL / Supabase
-- Armazena: Cabeçalho da Boleta, Imóvel, Recipientes, Medidas, Amostras e Retorno
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. BOLETAS (Cabeçalho da atividade + retorno programado)
CREATE TABLE IF NOT EXISTS public.boletas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  codigo_externo TEXT UNIQUE,
  tipo_atividade TEXT NOT NULL,
  data_atividade DATE NOT NULL,
  area TEXT,
  municipio TEXT NOT NULL DEFAULT 'Santos',
  setor_censitario TEXT,
  quart TEXT NOT NULL,
  tipo_trabalho TEXT NOT NULL CHECK (tipo_trabalho IN ('Rotina', 'Pendência')),
  prog_retorno TEXT,
  email_calendario TEXT,
  criado_por TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. IMÓVEIS VISITADOS (Vinculado à boleta + situação TRAB / PEND)
CREATE TABLE IF NOT EXISTS public.imoveis (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  boleta_id UUID NOT NULL REFERENCES public.boletas(id) ON DELETE CASCADE,
  cad_ou_os TEXT NOT NULL,
  endereco TEXT NOT NULL,
  numero TEXT NOT NULL,
  compl TEXT,
  trab BOOLEAN NOT NULL DEFAULT FALSE,
  pend TEXT CHECK (pend IS NULL OR pend IN ('', 'F', 'D', 'T', 'P', 'R')),
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. RECIPIENTES + MEDIDAS DE CONTROLE APLICADAS
CREATE TABLE IF NOT EXISTS public.recipientes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  boleta_id UUID NOT NULL REFERENCES public.boletas(id) ON DELETE CASCADE,
  imovel_id UUID REFERENCES public.imoveis(id) ON DELETE CASCADE,
  ordem_entrada INTEGER NOT NULL DEFAULT 1,
  salvo_confirmado BOOLEAN NOT NULL DEFAULT FALSE,
  tipo_recipiente TEXT,
  exist INTEGER NOT NULL DEFAULT 0,
  com_agua INTEGER NOT NULL DEFAULT 0,
  com_larva TEXT,
  med_mecanico BOOLEAN NOT NULL DEFAULT FALSE,
  med_prod_alter BOOLEAN NOT NULL DEFAULT FALSE,
  med_focal BOOLEAN NOT NULL DEFAULT FALSE,
  med_perifocal BOOLEAN NOT NULL DEFAULT FALSE,
  med_nebulizacao BOOLEAN NOT NULL DEFAULT FALSE,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. AMOSTRAS E LARVAS (Vinculadas a um recipiente específico ou avulsas na boleta)
CREATE TABLE IF NOT EXISTS public.amostras_larvas (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  boleta_id UUID NOT NULL REFERENCES public.boletas(id) ON DELETE CASCADE,
  recipiente_id UUID REFERENCES public.recipientes(id) ON DELETE CASCADE,
  origem TEXT NOT NULL DEFAULT 'Geral',
  codigo_amostra TEXT,
  exam TEXT,
  ae_aeg TEXT,
  ae_aab TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Índices para consultas rápidas no painel ADM e relatórios
CREATE INDEX IF NOT EXISTS idx_boletas_data ON public.boletas(data_atividade);
CREATE INDEX IF NOT EXISTS idx_boletas_quart ON public.boletas(quart);
CREATE INDEX IF NOT EXISTS idx_imoveis_boleta ON public.imoveis(boleta_id);
CREATE INDEX IF NOT EXISTS idx_recipientes_boleta ON public.recipientes(boleta_id);
CREATE INDEX IF NOT EXISTS idx_amostras_boleta ON public.amostras_larvas(boleta_id);

-- View consolidada para facilitar relatórios e consultas no painel ADM
CREATE OR REPLACE VIEW public.vw_resumo_adm AS
SELECT
  b.id AS boleta_id,
  b.codigo_externo,
  b.tipo_atividade,
  b.data_atividade,
  b.area,
  b.municipio,
  b.setor_censitario,
  b.quart,
  b.tipo_trabalho,
  b.prog_retorno,
  i.cad_ou_os,
  i.endereco,
  i.numero,
  i.compl,
  i.trab,
  i.pend,
  COUNT(r.id) AS total_recipientes,
  COALESCE(SUM(r.exist), 0) AS soma_exist,
  COALESCE(SUM(r.com_agua), 0) AS soma_com_agua,
  COUNT(*) FILTER (WHERE r.med_mecanico) AS qtd_mecanico,
  COUNT(*) FILTER (WHERE r.med_prod_alter) AS qtd_prod_alter,
  COUNT(*) FILTER (WHERE r.med_focal) AS qtd_focal,
  COUNT(*) FILTER (WHERE r.med_perifocal) AS qtd_perifocal,
  COUNT(*) FILTER (WHERE r.med_nebulizacao) AS qtd_nebulizacao,
  b.criado_em
FROM public.boletas b
LEFT JOIN public.imoveis i ON i.boleta_id = b.id
LEFT JOIN public.recipientes r ON r.boleta_id = b.id
GROUP BY
  b.id, b.codigo_externo, b.tipo_atividade, b.data_atividade, b.area,
  b.municipio, b.setor_censitario, b.quart, b.tipo_trabalho, b.prog_retorno,
  i.cad_ou_os, i.endereco, i.numero, i.compl, i.trab, i.pend, b.criado_em;