import React, { useEffect, useState, useMemo, useCallback } from 'react';
import { User, PhotographerEventAnalyticsItem, DailyEventViewPoint } from '../../types';
import api from '../../services/api';
import Spinner from '../Spinner';
import { includesNormalized } from '../../utils/stringUtils';
import {
  Eye, Users, Trophy, TrendingUp, Search, RefreshCw,
  Calendar, MapPin, ExternalLink, BarChart3, Clock,
  Lock, Building2, Share2, Link as LinkIcon
} from 'lucide-react';

interface PhotographerEventsAnalyticsProps {
  user: User;
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

type PeriodOption = 1 | 7 | 30 | 0; // 0 = all time
type SortOption = 'views' | 'net' | 'gross' | 'sales' | 'conversion' | 'recent';

const SOURCE_META: Record<string, { label: string; badgeClass: string; barClass: string }> = {
  whatsapp: { label: 'WhatsApp', badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200', barClass: 'bg-emerald-500' },
  instagram: { label: 'Instagram', badgeClass: 'bg-rose-50 text-rose-700 border-rose-200', barClass: 'bg-rose-500' },
  facebook: { label: 'Facebook', badgeClass: 'bg-blue-50 text-blue-700 border-blue-200', barClass: 'bg-blue-600' },
  google: { label: 'Google', badgeClass: 'bg-amber-50 text-amber-800 border-amber-200', barClass: 'bg-amber-500' },
  tiktok: { label: 'TikTok', badgeClass: 'bg-neutral-900 text-white border-neutral-800', barClass: 'bg-neutral-800' },
  twitter: { label: 'X / Twitter', badgeClass: 'bg-sky-50 text-sky-700 border-sky-200', barClass: 'bg-sky-500' },
  direct: { label: 'Direto', badgeClass: 'bg-neutral-100 text-neutral-700 border-neutral-200', barClass: 'bg-neutral-500' },
  other: { label: 'Outros', badgeClass: 'bg-slate-100 text-slate-700 border-slate-200', barClass: 'bg-slate-400' },
  none: { label: 'Sem acessos', badgeClass: 'bg-neutral-50 text-neutral-400 border-neutral-200', barClass: 'bg-neutral-300' },
};

const formatBRL = (value: number) =>
  Number(value || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

const formatDateTime = (iso?: string | null): string => {
  if (!iso) return 'Sem visitas ainda';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return 'Sem visitas ainda';
  return `${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
};

const formatEventDate = (iso?: string | null): string => {
  if (!iso) return '—';
  const clean = iso.substring(0, 10).replace(/-/g, '/');
  const d = new Date(clean);
  if (!isNaN(d.getTime())) return d.toLocaleDateString('pt-BR');
  const fallback = new Date(iso);
  return isNaN(fallback.getTime()) ? '—' : fallback.toLocaleDateString('pt-BR');
};

const PhotographerEventsAnalytics: React.FC<PhotographerEventsAnalyticsProps> = ({ user, showToast }) => {
  const [events, setEvents] = useState<PhotographerEventAnalyticsItem[]>([]);
  const [dailyViews, setDailyViews] = useState<DailyEventViewPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [period, setPeriod] = useState<PeriodOption>(30);
  const [searchTerm, setSearchTerm] = useState('');
  const [sortBy, setSortBy] = useState<SortOption>('views');

  const fetchData = useCallback(async (days: PeriodOption, isManual = false) => {
    if (isManual) setRefreshing(true);
    else setLoading(true);
    setErrorMsg(null);

    try {
      const chartDays = days === 1 ? 7 : days === 0 ? 30 : days;
      const [analyticsData, dailyData] = await Promise.all([
        api.getPhotographerEventsAnalytics(user.id, days === 0 ? null : days),
        api.getPhotographerEventsDailyViews(user.id, chartDays),
      ]);
      setEvents(analyticsData);
      setDailyViews(dailyData);
    } catch (err: any) {
      console.error('Failed to load photographer event analytics:', err);
      setErrorMsg(err?.message || 'Erro ao carregar desempenho dos seus eventos.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [user.id]);

  useEffect(() => {
    fetchData(period);
  }, [period, fetchData]);

  const summary = useMemo(() => {
    const totalViews = events.reduce((acc, e) => acc + e.total_views, 0);
    const totalUnique = events.reduce((acc, e) => acc + e.unique_visitors, 0);
    const totalSales = events.reduce((acc, e) => acc + e.sales_count, 0);
    const totalGross = events.reduce((acc, e) => acc + e.gross_revenue, 0);
    const totalFees = events.reduce((acc, e) => acc + e.total_fees, 0);
    const totalNet = events.reduce((acc, e) => acc + e.net_revenue, 0);
    const avgConversion = totalUnique > 0 ? Number(((totalSales / totalUnique) * 100).toFixed(2)) : 0;

    const bestEvent = [...events].sort(
      (a, b) => b.total_views - a.total_views || b.net_revenue - a.net_revenue
    )[0] || null;

    const sourceTotals: Record<string, number> = {};
    events.forEach(ev => {
      Object.entries(ev.sources_breakdown || {}).forEach(([src, cnt]) => {
        sourceTotals[src] = (sourceTotals[src] || 0) + Number(cnt || 0);
      });
    });

    const sortedSources = Object.entries(sourceTotals)
      .filter(([, cnt]) => cnt > 0)
      .sort((a, b) => b[1] - a[1]);

    const topSourceKey = sortedSources[0]?.[0] || 'none';
    const topSourceCount = sortedSources[0]?.[1] || 0;

    return {
      totalViews,
      totalUnique,
      totalSales,
      totalGross,
      totalFees,
      totalNet,
      avgConversion,
      bestEvent,
      sortedSources,
      topSourceKey,
      topSourceCount,
    };
  }, [events]);

  const filteredEvents = useMemo(() => {
    const list = events.filter(ev => {
      if (!searchTerm.trim()) return true;
      return (
        includesNormalized(ev.event_name, searchTerm) ||
        includesNormalized(ev.category_name, searchTerm) ||
        (ev.location && includesNormalized(ev.location, searchTerm))
      );
    });

    return [...list].sort((a, b) => {
      switch (sortBy) {
        case 'net':
          return b.net_revenue - a.net_revenue || b.total_views - a.total_views;
        case 'gross':
          return b.gross_revenue - a.gross_revenue || b.total_views - a.total_views;
        case 'sales':
          return b.sales_count - a.sales_count || b.net_revenue - a.net_revenue;
        case 'conversion':
          return b.conversion_rate - a.conversion_rate || b.sales_count - a.sales_count;
        case 'recent':
          return new Date(b.event_date || b.created_at).getTime() - new Date(a.event_date || a.created_at).getTime();
        case 'views':
        default:
          return b.total_views - a.total_views || b.unique_visitors - a.unique_visitors || b.net_revenue - a.net_revenue;
      }
    });
  }, [events, searchTerm, sortBy]);

  const maxViewsInList = useMemo(() => Math.max(1, ...filteredEvents.map(e => e.total_views)), [filteredEvents]);
  const maxDailyViews = useMemo(() => Math.max(1, ...dailyViews.map(d => d.total_views)), [dailyViews]);

  const handleCopyEventLink = (eventId: string) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : 'https://www.fotoclic.com.br';
    const url = `${origin}/evento/${eventId}`;
    navigator.clipboard?.writeText(url);
    showToast?.('Link do evento copiado! Compartilhe no WhatsApp ou Instagram.', 'success');
  };

  const periodOptions: { value: PeriodOption; label: string }[] = [
    { value: 1, label: 'Hoje (24h)' },
    { value: 7, label: '7 dias' },
    { value: 30, label: '30 dias' },
    { value: 0, label: 'Todo período' },
  ];

  return (
    <div className="space-y-6 pb-16">
      {/* Cabeçalho */}
      <div className="bg-white p-6 rounded-2xl border border-neutral-100 shadow-sm flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <div className="flex items-center gap-2.5 mb-1">
            <span className="p-2 bg-primary/10 rounded-xl text-primary">
              <BarChart3 size={22} />
            </span>
            <h1 className="text-2xl font-display font-bold text-neutral-900">
              Desempenho dos Eventos
            </h1>
          </div>
          <p className="text-sm text-neutral-500">
            Descubra qual foi o seu melhor evento, de onde vêm seus clientes e acompanhe com transparência o valor bruto, taxas e líquido.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
          <div className="inline-flex bg-neutral-100 p-1 rounded-xl">
            {periodOptions.map(opt => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setPeriod(opt.value)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  period === opt.value
                    ? 'bg-white text-neutral-900 shadow-xs'
                    : 'text-neutral-500 hover:text-neutral-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => fetchData(period, true)}
            disabled={refreshing}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-neutral-100 hover:bg-neutral-200 text-neutral-700 transition-colors flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
            <span>Atualizar</span>
          </button>
        </div>
      </div>

      {errorMsg && (
        <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl text-sm font-medium">
          {errorMsg}
        </div>
      )}

      {loading ? (
        <div className="bg-white rounded-2xl p-16 border border-neutral-100 shadow-sm flex justify-center">
          <Spinner size="lg" label="Carregando audiência e faturamento dos seus eventos..." />
        </div>
      ) : (
        <>
          {/* 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            {/* KPI 1: Visitas */}
            <div className="bg-white p-5 rounded-2xl border border-neutral-100 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-400">Suas Visitas</span>
                <span className="p-2 rounded-lg bg-blue-50 text-blue-600"><Eye size={16} /></span>
              </div>
              <div className="text-3xl font-display font-bold text-neutral-900">
                {summary.totalViews.toLocaleString('pt-BR')}
              </div>
              <p className="text-xs text-neutral-500 mt-1 flex items-center gap-1">
                <Users size={12} className="text-neutral-400" />
                <span><strong>{summary.totalUnique.toLocaleString('pt-BR')}</strong> visitantes únicos em {events.length} evento(s)</span>
              </p>
            </div>

            {/* KPI 2: Melhor Evento */}
            <div className="bg-gradient-to-br from-neutral-900 to-neutral-800 text-white p-5 rounded-2xl shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-amber-300">🏆 Seu Melhor Evento</span>
                <span className="p-2 rounded-lg bg-amber-500/20 text-amber-300"><Trophy size={16} /></span>
              </div>
              {summary.bestEvent && (summary.bestEvent.total_views > 0 || summary.bestEvent.sales_count > 0) ? (
                <>
                  <div className="text-base font-bold leading-snug line-clamp-1" title={summary.bestEvent.event_name}>
                    {summary.bestEvent.event_name}
                  </div>
                  <div className="text-xs text-neutral-300 mt-1">
                    {summary.bestEvent.total_views.toLocaleString('pt-BR')} visitas • {summary.bestEvent.unique_visitors} únicos
                  </div>
                  <div className="mt-2.5 pt-2 border-t border-white/10 flex items-center justify-between text-xs">
                    <span className="text-emerald-400 font-bold">Líquido: {formatBRL(summary.bestEvent.net_revenue)}</span>
                    <span className="text-neutral-400">{summary.bestEvent.sales_count} venda(s)</span>
                  </div>
                </>
              ) : (
                <div className="mt-2">
                  <p className="text-sm font-semibold text-neutral-200">Aguardando visitas</p>
                  <p className="text-xs text-neutral-400 mt-1">
                    Compartilhe o link dos seus eventos para acompanhar qual gera mais acessos e vendas.
                  </p>
                </div>
              )}
            </div>

            {/* KPI 3: Principal Origem */}
            <div className="bg-white p-5 rounded-2xl border border-neutral-100 shadow-sm">
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-neutral-400">Canal Principal</span>
                <span className="p-2 rounded-lg bg-amber-50 text-amber-600"><Share2 size={16} /></span>
              </div>
              {summary.topSourceKey !== 'none' ? (
                <>
                  <div className="text-2xl font-display font-bold text-neutral-900">
                    {SOURCE_META[summary.topSourceKey]?.label || summary.topSourceKey}
                  </div>
                  <p className="text-xs text-neutral-500 mt-1">
                    <strong className="text-neutral-800">{summary.topSourceCount}</strong> visita(s) ({summary.totalViews > 0 ? Math.round((summary.topSourceCount / summary.totalViews) * 100) : 0}% do total)
                  </p>
                </>
              ) : (
                <>
                  <div className="text-2xl font-display font-bold text-neutral-400">—</div>
                  <p className="text-xs text-neutral-400 mt-1">WhatsApp, Instagram, Google ou Direto</p>
                </>
              )}
            </div>

            {/* KPI 4: Transparência Financeira (Bruto - Taxas = Líquido) */}
            <div className="bg-white p-5 rounded-2xl border border-emerald-200 shadow-sm">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs font-bold uppercase tracking-wider text-emerald-700">Líquido (Você Recebe)</span>
                <span className="p-2 rounded-lg bg-emerald-50 text-emerald-600"><TrendingUp size={16} /></span>
              </div>
              <div className="text-2xl font-display font-bold text-emerald-700">
                {formatBRL(summary.totalNet)}
              </div>
              <div className="mt-2 pt-2 border-t border-neutral-100 space-y-0.5 text-[11px]">
                <div className="flex justify-between text-neutral-600">
                  <span>Valor Bruto ({summary.totalSales} venda{summary.totalSales !== 1 ? 's' : ''}):</span>
                  <span className="font-semibold text-neutral-800">{formatBRL(summary.totalGross)}</span>
                </div>
                <div className="flex justify-between text-rose-600">
                  <span>Taxas (Plataforma + Gateway):</span>
                  <span className="font-semibold">- {formatBRL(summary.totalFees)}</span>
                </div>
              </div>
            </div>
          </div>

          {/* Gráficos: Evolução Diária + Origem */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 bg-white p-6 rounded-2xl border border-neutral-100 shadow-sm">
              <div className="flex items-center justify-between mb-5">
                <div>
                  <h2 className="text-base font-display font-bold text-neutral-900">Visitas por Dia</h2>
                  <p className="text-xs text-neutral-500">Últimos {dailyViews.length} dias de acessos de clientes nos seus eventos</p>
                </div>
                <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-neutral-100 text-neutral-600">
                  Conversão média: {summary.avgConversion.toFixed(1).replace('.', ',')}%
                </span>
              </div>

              <div className="h-44 flex items-end gap-1.5 sm:gap-2 pt-4">
                {dailyViews.map((day) => {
                  const pct = day.total_views > 0 ? Math.max(8, Math.round((day.total_views / maxDailyViews) * 100)) : 3;
                  const shortDate = day.view_date.slice(5).split('-').reverse().join('/');
                  return (
                    <div key={day.view_date} className="flex-1 flex flex-col items-center h-full justify-end group relative min-w-0">
                      <div className="opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none absolute -top-11 bg-neutral-900 text-white text-[10px] font-semibold px-2 py-1 rounded-lg whitespace-nowrap z-20 shadow-lg">
                        {shortDate}: {day.total_views} visitas ({day.unique_visitors} únicos)
                      </div>
                      <div className="w-full flex-1 flex items-end justify-center">
                        <div
                          className={`w-full max-w-[26px] rounded-t-md transition-all duration-300 ${
                            day.total_views > 0 ? 'bg-primary group-hover:bg-primary-dark' : 'bg-neutral-100'
                          }`}
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className="text-[10px] text-neutral-400 mt-1.5 truncate max-w-full">
                        {dailyViews.length <= 14 ? shortDate : (Number(day.view_date.slice(8)) % 3 === 0 ? shortDate : '')}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="bg-white p-6 rounded-2xl border border-neutral-100 shadow-sm flex flex-col">
              <div className="mb-4">
                <h2 className="text-base font-display font-bold text-neutral-900">De onde vêm seus clientes</h2>
                <p className="text-xs text-neutral-500">Origem dos acessos nos seus eventos</p>
              </div>
              {summary.sortedSources.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center py-8 text-neutral-400">
                  <Share2 size={26} className="mb-2 text-neutral-300" />
                  <p className="text-xs font-medium text-neutral-500">Nenhuma origem registrada ainda</p>
                  <p className="text-[11px] text-neutral-400 mt-1 max-w-[220px]">
                    Divulgue o link dos seus eventos nos grupos de WhatsApp e nos Stories do Instagram para acompanhar aqui!
                  </p>
                </div>
              ) : (
                <div className="space-y-3.5 flex-1">
                  {summary.sortedSources.map(([src, count]) => {
                    const meta = SOURCE_META[src] || SOURCE_META.other;
                    const pct = summary.totalViews > 0 ? Math.round((count / summary.totalViews) * 100) : 0;
                    return (
                      <div key={src}>
                        <div className="flex items-center justify-between text-xs mb-1">
                          <span className="font-bold text-neutral-700">{meta.label}</span>
                          <span className="text-neutral-500 font-semibold">
                            {count} <span className="text-neutral-400">({pct}%)</span>
                          </span>
                        </div>
                        <div className="w-full h-2 bg-neutral-100 rounded-full overflow-hidden">
                          <div className={`h-full rounded-full ${meta.barClass}`} style={{ width: `${Math.max(4, pct)}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Filtros */}
          <div className="bg-white p-4 rounded-2xl border border-neutral-100 shadow-sm flex flex-col sm:flex-row gap-3 justify-between items-stretch sm:items-center">
            <div className="relative flex-1 max-w-md">
              <Search size={16} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-neutral-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar nos seus eventos..."
                className="w-full pl-10 pr-4 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-primary focus:bg-white text-neutral-900"
              />
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-xl text-xs font-bold text-neutral-800 focus:outline-none focus:ring-2 focus:ring-primary cursor-pointer"
            >
              <option value="views">Ordenar: Mais Visitados</option>
              <option value="net">Ordenar: Maior Valor Líquido</option>
              <option value="gross">Ordenar: Maior Valor Bruto</option>
              <option value="sales">Ordenar: Mais Vendas</option>
              <option value="conversion">Ordenar: Maior Conversão</option>
              <option value="recent">Ordenar: Mais Recentes</option>
            </select>
          </div>

          {/* Lista / Tabela Completa de Eventos do Fotógrafo */}
          <div className="bg-white rounded-2xl border border-neutral-100 shadow-sm overflow-hidden">
            <div className="px-5 py-3.5 border-b border-neutral-100 flex flex-wrap items-center justify-between gap-2 bg-neutral-50/50">
              <span className="text-xs font-bold uppercase tracking-wider text-neutral-500">
                Seus Eventos ({filteredEvents.length})
              </span>
              <span className="text-[11px] text-neutral-400">
                Transparência financeira: Valor Bruto − Taxas (Plataforma + Gateway) = Líquido
              </span>
            </div>

            {filteredEvents.length === 0 ? (
              <div className="p-12 text-center text-neutral-500">
                <BarChart3 size={36} className="mx-auto mb-3 text-neutral-300" />
                <p className="font-bold text-neutral-700">Nenhum evento encontrado</p>
                <p className="text-xs text-neutral-400 mt-1">Crie eventos na aba &quot;Meus Eventos&quot; para acompanhar o desempenho aqui.</p>
              </div>
            ) : (
              <>
                {/* Mobile Cards */}
                <div className="md:hidden divide-y divide-neutral-100">
                  {filteredEvents.map((ev, idx) => {
                    const srcMeta = SOURCE_META[ev.top_source] || SOURCE_META.none;
                    return (
                      <div key={ev.event_id} className="p-4 space-y-3">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold ${
                                idx === 0 && ev.total_views > 0 ? 'bg-amber-100 text-amber-800' : 'bg-neutral-100 text-neutral-600'
                              }`}>
                                #{idx + 1}
                              </span>
                              <h3 className="font-bold text-neutral-900 text-sm truncate">{ev.event_name}</h3>
                            </div>
                            <p className="text-[11px] text-neutral-500 mt-1">
                              {formatEventDate(ev.event_date)} • {ev.category_name} • {ev.photos_count} foto(s)
                            </p>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border shrink-0 ${srcMeta.badgeClass}`}>
                            {srcMeta.label}
                          </span>
                        </div>

                        <div className="grid grid-cols-2 gap-2 text-xs bg-neutral-50 p-3 rounded-xl border border-neutral-100">
                          <div>
                            <div className="text-[10px] text-neutral-400 uppercase font-bold">Audiência</div>
                            <div className="font-bold text-neutral-900 mt-0.5">{ev.total_views} visitas</div>
                            <div className="text-[11px] text-neutral-500">{ev.unique_visitors} único(s) • {ev.conversion_rate.toFixed(1).replace('.', ',')}% conv.</div>
                          </div>
                          <div className="text-right">
                            <div className="text-[10px] text-emerald-700 uppercase font-bold">Líquido ({ev.sales_count} venda{ev.sales_count !== 1 ? 's' : ''})</div>
                            <div className="font-bold text-emerald-700 text-sm mt-0.5">{formatBRL(ev.net_revenue)}</div>
                            <div className="text-[10px] text-neutral-500">
                              Bruto {formatBRL(ev.gross_revenue)} − Taxas {formatBRL(ev.total_fees)}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1">
                          <span className="text-[10px] text-neutral-400 flex items-center gap-1">
                            <Clock size={10} /> {formatDateTime(ev.last_view_at)}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => handleCopyEventLink(ev.event_id)}
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-primary/10 text-primary-dark"
                            >
                              Copiar Link
                            </button>
                            <a
                              href={`/evento/${ev.event_id}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-neutral-100 text-neutral-700"
                            >
                              Abrir
                            </a>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left text-sm text-neutral-600 min-w-[920px]">
                    <thead className="bg-neutral-50 text-[11px] font-bold uppercase tracking-wider text-neutral-500 border-b border-neutral-100">
                      <tr>
                        <th className="py-3.5 px-4 w-12 text-center">#</th>
                        <th className="py-3.5 px-4">Evento</th>
                        <th className="py-3.5 px-4">Audiência</th>
                        <th className="py-3.5 px-4 text-center">Origem</th>
                        <th className="py-3.5 px-4 text-right">Valor Bruto</th>
                        <th className="py-3.5 px-4 text-right">Taxas</th>
                        <th className="py-3.5 px-4 text-right">Líquido (Você Recebe)</th>
                        <th className="py-3.5 px-4 text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {filteredEvents.map((ev, idx) => {
                        const rank = idx + 1;
                        const barPct = ev.total_views > 0 ? Math.max(6, Math.round((ev.total_views / maxViewsInList) * 100)) : 0;
                        const srcMeta = SOURCE_META[ev.top_source] || SOURCE_META.none;
                        const breakdownTooltip = Object.entries(ev.sources_breakdown || {})
                          .sort((a, b) => Number(b[1]) - Number(a[1]))
                          .map(([k, v]) => `${SOURCE_META[k]?.label || k}: ${v}`)
                          .join(' | ');

                        return (
                          <tr key={ev.event_id} className="hover:bg-neutral-50/70 transition-colors">
                            <td className="py-4 px-4 text-center">
                              {rank <= 3 && ev.total_views > 0 ? (
                                <span
                                  className={`inline-flex items-center justify-center w-7 h-7 rounded-full text-xs font-extrabold ${
                                    rank === 1
                                      ? 'bg-amber-100 text-amber-800 border border-amber-300'
                                      : rank === 2
                                        ? 'bg-neutral-200 text-neutral-700'
                                        : 'bg-orange-100 text-orange-800'
                                  }`}
                                >
                                  {rank}º
                                </span>
                              ) : (
                                <span className="text-xs font-semibold text-neutral-400">{rank}</span>
                              )}
                            </td>

                            <td className="py-4 px-4 max-w-[260px]">
                              <div className="font-bold text-neutral-900 line-clamp-1" title={ev.event_name}>
                                {ev.event_name}
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-neutral-500 mt-1">
                                <span className="inline-flex items-center gap-1">
                                  <Calendar size={11} className="text-neutral-400" />
                                  {formatEventDate(ev.event_date)}
                                </span>
                                <span className="px-1.5 py-0.5 rounded bg-neutral-100 text-neutral-600 font-medium">
                                  {ev.photos_count} foto{ev.photos_count !== 1 ? 's' : ''}
                                </span>
                                {ev.is_photos_private && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 font-semibold">
                                    <Lock size={10} /> Facial
                                  </span>
                                )}
                                {ev.is_team_event && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold">
                                    <Building2 size={10} /> Equipe
                                  </span>
                                )}
                              </div>
                              {ev.location && (
                                <div className="text-[11px] text-neutral-400 flex items-center gap-1 mt-0.5 truncate" title={ev.location}>
                                  <MapPin size={10} className="shrink-0" />
                                  <span className="truncate">{ev.location}</span>
                                </div>
                              )}
                            </td>

                            <td className="py-4 px-4 min-w-[175px]">
                              <div className="flex items-baseline justify-between gap-2">
                                <span className="text-base font-display font-bold text-neutral-900">
                                  {ev.total_views.toLocaleString('pt-BR')}
                                </span>
                                <span className="text-[11px] font-semibold text-neutral-500">
                                  {ev.unique_visitors} único{ev.unique_visitors !== 1 ? 's' : ''}
                                </span>
                              </div>
                              <div className="w-full h-1.5 bg-neutral-100 rounded-full overflow-hidden my-1.5">
                                <div className="h-full bg-primary rounded-full" style={{ width: `${barPct}%` }} />
                              </div>
                              <div className="text-[10px] text-neutral-400 flex items-center gap-1">
                                <Clock size={10} />
                                <span>{formatDateTime(ev.last_view_at)}</span>
                              </div>
                            </td>

                            <td className="py-4 px-4 text-center">
                              <span
                                title={breakdownTooltip || 'Sem acessos registrados'}
                                className={`inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold border ${srcMeta.badgeClass}`}
                              >
                                {srcMeta.label}
                              </span>
                            </td>

                            <td className="py-4 px-4 text-right">
                              <div className="font-semibold text-neutral-800">{formatBRL(ev.gross_revenue)}</div>
                              <div className="text-[11px] text-neutral-400">
                                {ev.sales_count} venda{ev.sales_count !== 1 ? 's' : ''}
                              </div>
                            </td>

                            <td className="py-4 px-4 text-right">
                              <div className={`font-semibold ${ev.total_fees > 0 ? 'text-rose-600' : 'text-neutral-400'}`}>
                                {ev.total_fees > 0 ? `- ${formatBRL(ev.total_fees)}` : 'R$ 0,00'}
                              </div>
                              <div className="text-[10px] text-neutral-400">Plataforma + Gateway</div>
                            </td>

                            <td className="py-4 px-4 text-right">
                              <div className="font-display font-bold text-base text-emerald-700">
                                {formatBRL(ev.net_revenue)}
                              </div>
                              <div className="text-[11px] text-neutral-500">
                                <span className={ev.conversion_rate > 0 ? 'font-bold text-emerald-600' : 'text-neutral-400'}>
                                  {ev.conversion_rate.toFixed(1).replace('.', ',')}% conv.
                                </span>
                              </div>
                            </td>

                            <td className="py-4 px-4 text-right">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleCopyEventLink(ev.event_id)}
                                  className="p-2 rounded-lg bg-primary/10 hover:bg-primary/20 text-primary-dark transition-colors cursor-pointer"
                                  title="Copiar link do evento para divulgar"
                                >
                                  <LinkIcon size={14} />
                                </button>
                                <a
                                  href={`/evento/${ev.event_id}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="p-2 rounded-lg bg-neutral-100 hover:bg-neutral-200 text-neutral-700 transition-colors"
                                  title="Abrir evento em nova aba"
                                >
                                  <ExternalLink size={14} />
                                </a>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
};

export default PhotographerEventsAnalytics;
