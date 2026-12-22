import React, { useEffect, useState, useCallback } from 'react';
import { PhotoEvent } from '../../types';
import api from '../../services/api';
import { useToast } from '../../contexts/ToastContext';
import { Zap, Copy, Check, Eye, EyeOff, RefreshCw, Camera, Radio, ShieldCheck, X, CheckCircle2, AlertTriangle, Clock, Wifi, Video, Gauge } from 'lucide-react';

interface ClicFastModalProps {
    event: PhotoEvent;
    photographerId: string;
    onClose: () => void;
    onUpdated?: (eventId: string, summary: { is_enabled: boolean; photos_received_count: number; last_upload_at: string | null }) => void;
}

interface ClicFastCredential {
    id: string;
    event_id: string;
    ftp_username: string;
    ftp_password: string;
    is_enabled: boolean;
    default_photo_price: number;
    auto_index_faces: boolean;
    photos_received_count: number;
    last_upload_at: string | null;
}

interface ClicFastLog {
    id: string;
    file_name: string;
    file_size_bytes?: number | null;
    status: 'processing' | 'published' | 'failed' | 'rejected';
    photo_id?: string | null;
    faces_indexed?: number;
    processing_ms?: number | null;
    error_message?: string | null;
    received_at: string;
}

const formatTimeAgo = (iso?: string | null) => {
    if (!iso) return 'Nenhum envio ainda';
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
    if (diffSec < 60) return `há ${diffSec}s`;
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return `há ${diffMin} min`;
    const diffH = Math.floor(diffMin / 60);
    if (diffH < 24) return `há ${diffH}h`;
    return new Date(iso).toLocaleDateString('pt-BR');
};

const ClicFastModal: React.FC<ClicFastModalProps> = ({ event, photographerId, onClose, onUpdated }) => {
    const { showToast } = useToast();
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [rotating, setRotating] = useState(false);
    const [refreshingLogs, setRefreshingLogs] = useState(false);

    const [host, setHost] = useState('ftp.fotoclic.com.br');
    const [port, setPort] = useState(21);
    const [credential, setCredential] = useState<ClicFastCredential | null>(null);
    const [logs, setLogs] = useState<ClicFastLog[]>([]);

    const [isEnabled, setIsEnabled] = useState(true);
    const [defaultPrice, setDefaultPrice] = useState('15.00');
    const [autoIndexFaces, setAutoIndexFaces] = useState(true);
    const [showPassword, setShowPassword] = useState(false);
    const [copiedField, setCopiedField] = useState<string | null>(null);
    const [activeGuide, setActiveGuide] = useState<'sony' | 'canon' | 'nikon' | 'fuji' | 'filezilla'>('sony');

    const loadStatus = useCallback(async (silent = false) => {
        if (!silent) setLoading(true);
        else setRefreshingLogs(true);
        try {
            const data = await api.getClicFastEventStatus(event.id, photographerId);
            setHost(data.host || 'ftp.fotoclic.com.br');
            setPort(data.port || 21);
            setLogs(data.logs || []);
            if (data.credential) {
                setCredential(data.credential);
                setIsEnabled(Boolean(data.credential.is_enabled));
                setDefaultPrice(Number(data.credential.default_photo_price || 15).toFixed(2));
                setAutoIndexFaces(data.credential.auto_index_faces !== false);
            } else {
                setCredential(null);
                setIsEnabled(true);
                setDefaultPrice('15.00');
                setAutoIndexFaces(true);
            }
        } catch (err: any) {
            showToast(err.message || 'Erro ao carregar dados do ClicFast.', 'error');
        } finally {
            setLoading(false);
            setRefreshingLogs(false);
        }
    }, [event.id, photographerId, showToast]);

    useEffect(() => {
        loadStatus(false);
    }, [loadStatus]);

    const handleCopy = (label: string, val: string) => {
        navigator.clipboard.writeText(val);
        setCopiedField(label);
        showToast(`${label} copiado!`, 'success');
        setTimeout(() => setCopiedField(null), 2000);
    };

    const handleSave = async (nextEnabled?: boolean) => {
        const parsedPrice = parseFloat(defaultPrice.replace(',', '.'));
        if (isNaN(parsedPrice) || parsedPrice < 1) {
            showToast('Informe um preço padrão válido (mínimo R$ 1,00).', 'error');
            return;
        }
        const finalEnabled = nextEnabled !== undefined ? nextEnabled : isEnabled;
        setSaving(true);
        try {
            const res = await api.saveClicFastSettings({
                eventId: event.id,
                isEnabled: finalEnabled,
                defaultPhotoPrice: parsedPrice,
                autoIndexFaces,
                photographerId,
            });
            if (res.credential) {
                setCredential(res.credential);
                setIsEnabled(Boolean(res.credential.is_enabled));
                setDefaultPrice(Number(res.credential.default_photo_price || parsedPrice).toFixed(2));
                onUpdated?.(event.id, {
                    is_enabled: res.credential.is_enabled,
                    photos_received_count: res.credential.photos_received_count || 0,
                    last_upload_at: res.credential.last_upload_at || null,
                });
            }
            showToast(
                finalEnabled
                    ? '⚡ ClicFast ativado! Suas credenciais FTP estão prontas para a câmera.'
                    : 'ClicFast pausado neste evento. Envios FTP bloqueados.',
                'success'
            );
        } catch (err: any) {
            showToast(err.message || 'Falha ao salvar ClicFast.', 'error');
        } finally {
            setSaving(false);
        }
    };

    const handleRotatePassword = async () => {
        setRotating(true);
        try {
            const res = await api.rotateClicFastPassword(event.id, photographerId);
            if (res.credential) {
                setCredential(res.credential);
                setShowPassword(true);
            }
            showToast('Nova senha FTP gerada! A senha antiga foi desativada imediatamente.', 'success');
        } catch (err: any) {
            showToast(err.message || 'Erro ao gerar nova senha.', 'error');
        } finally {
            setRotating(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
            <div className="bg-white rounded-3xl max-w-2xl w-full max-h-[92vh] overflow-y-auto shadow-2xl border border-neutral-200">
                {/* Header Slate + Laranja FotoClic */}
                <div className="bg-slate-900 text-white px-5 sm:px-6 py-5 rounded-t-3xl flex items-start justify-between gap-3">
                    <div>
                        <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-orange-500/20 text-orange-300 border border-orange-500/30 mb-2">
                            <Zap size={12} className="fill-orange-400 text-orange-400" />
                            ClicFast • FTP Direto da Câmera
                        </div>
                        <h2 className="text-lg sm:text-xl font-display font-extrabold leading-tight line-clamp-1">
                            {event.name}
                        </h2>
                        <p className="text-xs text-slate-300 mt-1">
                            Envie <strong>fotos e vídeos</strong> direto da câmera profissional para esta pasta em segundos — já numerados, com marca d'água e reconhecimento facial.
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        className="p-2 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 transition-colors shrink-0"
                    >
                        <X size={20} />
                    </button>
                </div>

                {loading ? (
                    <div className="p-10 text-center">
                        <div className="inline-block w-8 h-8 border-4 border-orange-500 border-t-transparent rounded-full animate-spin mb-3" />
                        <p className="text-sm text-neutral-500 font-medium">Carregando ClicFast...</p>
                    </div>
                ) : (
                    <div className="p-5 sm:p-6 space-y-5">
                        {/* Bloco 1: Controle Ligar/Desligar + Preço Padrão */}
                        <div className="bg-neutral-50 border border-neutral-200 rounded-2xl p-4 space-y-4">
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div className="flex items-center gap-2.5">
                                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                                        credential?.is_enabled ? 'bg-emerald-100 text-emerald-700' : 'bg-neutral-200 text-neutral-500'
                                    }`}>
                                        <Radio size={20} className={credential?.is_enabled ? 'animate-pulse' : ''} />
                                    </div>
                                    <div>
                                        <p className="text-sm font-bold text-neutral-900">
                                            {credential
                                                ? credential.is_enabled
                                                    ? '🟢 ClicFast Ativo neste evento'
                                                    : '⚪ ClicFast Pausado neste evento'
                                                : 'Ative para gerar seu acesso FTP exclusivo'}
                                        </p>
                                        <p className="text-xs text-neutral-500">
                                            {credential
                                                ? `${credential.photos_received_count} arquivo(s) recebido(s) • Último envio: ${formatTimeAgo(credential.last_upload_at)}`
                                                : 'Gera usuário e senha isolados apenas para esta pasta.'}
                                        </p>
                                    </div>
                                </div>

                                {credential && (
                                    <button
                                        type="button"
                                        disabled={saving}
                                        onClick={() => handleSave(!credential.is_enabled)}
                                        className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-colors shrink-0 disabled:opacity-50 ${
                                            credential.is_enabled
                                                ? 'bg-red-50 hover:bg-red-100 text-red-700 border border-red-200'
                                                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                        }`}
                                    >
                                        {credential.is_enabled ? 'Desligar ClicFast' : 'Ligar ClicFast'}
                                    </button>
                                )}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-3 border-t border-neutral-200/80">
                                <div>
                                    <label className="block text-[11px] font-bold text-neutral-600 uppercase tracking-wider mb-1">
                                        Preço padrão por foto / vídeo (R$)
                                    </label>
                                    <input
                                        type="number"
                                        step="0.50"
                                        min="1"
                                        value={defaultPrice}
                                        onChange={(e) => setDefaultPrice(e.target.value)}
                                        className="w-full px-3.5 py-2 text-sm font-bold bg-white border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-orange-500"
                                    />
                                </div>

                                <div className="flex flex-col justify-end">
                                    <label className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-white border border-neutral-200 cursor-pointer text-xs font-semibold text-neutral-700">
                                        <input
                                            type="checkbox"
                                            checked={autoIndexFaces}
                                            onChange={(e) => setAutoIndexFaces(e.target.checked)}
                                            className="w-4 h-4 accent-orange-500"
                                        />
                                        <span>Reconhecimento Facial automático (IA)</span>
                                    </label>
                                </div>
                            </div>

                            <button
                                type="button"
                                disabled={saving}
                                onClick={() => handleSave(credential ? credential.is_enabled : true)}
                                className="w-full py-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white text-sm font-extrabold shadow-sm transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
                            >
                                <Zap size={16} />
                                {saving
                                    ? 'Salvando...'
                                    : credential
                                        ? 'Salvar Configurações do ClicFast'
                                        : '⚡ Ativar ClicFast e Gerar Credenciais FTP'}
                            </button>
                        </div>

                        {/* Bloco 2: Credenciais FTP da Pasta (prontas para copiar na câmera!) */}
                        {credential && (
                            <div className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5 space-y-3 border border-slate-800">
                                <div className="flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2">
                                        <Camera size={16} className="text-orange-400" />
                                        <h3 className="text-sm font-bold">Dados FTP para colocar na Câmera</h3>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={handleRotatePassword}
                                        disabled={rotating}
                                        className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 inline-flex items-center gap-1 disabled:opacity-50"
                                    >
                                        <RefreshCw size={12} className={rotating ? 'animate-spin' : ''} />
                                        Gerar Nova Senha
                                    </button>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                                    {/* Servidor */}
                                    <div className="bg-slate-800/80 rounded-xl p-3 border border-slate-700/70 flex items-center justify-between gap-2">
                                        <div className="min-w-0">
                                            <p className="text-[10px] uppercase text-slate-400 font-bold">Servidor / Host FTP</p>
                                            <p className="font-mono font-bold text-sm text-white truncate">{host}</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => handleCopy('Servidor FTP', host)}
                                            className="p-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white shrink-0"
                                            title="Copiar Servidor"
                                        >
                                            {copiedField === 'Servidor FTP' ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                                        </button>
                                    </div>

                                    {/* Porta & Modo */}
                                    <div className="bg-slate-800/80 rounded-xl p-3 border border-slate-700/70 flex items-center justify-between gap-2">
                                        <div>
                                            <p className="text-[10px] uppercase text-slate-400 font-bold">Porta • Modo • Pasta</p>
                                            <p className="font-mono font-bold text-sm text-white">{port} • Passivo • /</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => handleCopy('Porta', String(port))}
                                            className="p-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white shrink-0"
                                            title="Copiar Porta"
                                        >
                                            {copiedField === 'Porta' ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                                        </button>
                                    </div>

                                    {/* Usuário */}
                                    <div className="bg-slate-800/80 rounded-xl p-3 border border-slate-700/70 flex items-center justify-between gap-2">
                                        <div className="min-w-0">
                                            <p className="text-[10px] uppercase text-slate-400 font-bold">Usuário Exclusivo</p>
                                            <p className="font-mono font-bold text-sm text-orange-300 truncate">{credential.ftp_username}</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => handleCopy('Usuário FTP', credential.ftp_username)}
                                            className="p-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white shrink-0"
                                            title="Copiar Usuário"
                                        >
                                            {copiedField === 'Usuário FTP' ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                                        </button>
                                    </div>

                                    {/* Senha */}
                                    <div className="bg-slate-800/80 rounded-xl p-3 border border-slate-700/70 flex items-center justify-between gap-2">
                                        <div className="min-w-0">
                                            <p className="text-[10px] uppercase text-slate-400 font-bold">Senha da Pasta</p>
                                            <p className="font-mono font-bold text-sm text-emerald-300 truncate">
                                                {showPassword ? credential.ftp_password : '••••••••••'}
                                            </p>
                                        </div>
                                        <div className="flex items-center gap-1 shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => setShowPassword((s) => !s)}
                                                className="p-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white"
                                                title={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                                            >
                                                {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleCopy('Senha FTP', credential.ftp_password)}
                                                className="p-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-white"
                                                title="Copiar Senha"
                                            >
                                                {copiedField === 'Senha FTP' ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                <p className="text-[11px] text-slate-400 flex items-center gap-1.5 pt-1">
                                    <ShieldCheck size={13} className="text-emerald-400 shrink-0" />
                                    Acesso isolado: aceita <strong>Fotos (JPG, PNG, WebP até 35 MB)</strong> e <strong>Vídeos (MP4, MOV, WebM até 200 MB)</strong>. Arquivos RAW são ignorados na hora sem atrasar a fila.
                                </p>
                            </div>
                        )}

                        {/* Bloco 2.5: Dicas de Ouro para Velocidade Máxima na Câmera */}
                        <div className="bg-amber-50/90 border border-amber-200 rounded-2xl p-4 space-y-3">
                            <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <div className="w-7 h-7 rounded-lg bg-amber-500 text-white flex items-center justify-center shrink-0">
                                        <Gauge size={16} />
                                    </div>
                                    <div>
                                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-amber-950">
                                            Configure sua câmera para envio ultra-rápido (3 a 5s)
                                        </h3>
                                        <p className="text-[11px] text-amber-800">
                                            Nosso servidor publica em ~3s — a velocidade depende principalmente do tamanho do arquivo e do Wi-Fi da câmera:
                                        </p>
                                    </div>
                                </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                                <div className="bg-white rounded-xl p-3 border border-amber-200/80 space-y-1">
                                    <p className="font-extrabold text-neutral-900 flex items-center gap-1.5">
                                        <Camera size={14} className="text-orange-500 shrink-0" />
                                        1. JPEG tamanho M (~2–4 MB)
                                    </p>
                                    <p className="text-[11px] text-neutral-600 leading-snug">
                                        Evite enviar <strong>Extra Fine (12 MB+)</strong> ou <strong>RAW</strong>. Usar <strong>JPEG M / Standard</strong> mantém ótima qualidade para venda e sobe <strong>3x a 4x mais rápido</strong>!
                                    </p>
                                </div>

                                <div className="bg-white rounded-xl p-3 border border-amber-200/80 space-y-1">
                                    <p className="font-extrabold text-neutral-900 flex items-center gap-1.5">
                                        <Wifi size={14} className="text-emerald-600 shrink-0" />
                                        2. Wi-Fi 5 GHz ou 5G
                                    </p>
                                    <p className="text-[11px] text-neutral-600 leading-snug">
                                        Conecte a câmera em <strong>Wi-Fi 5 GHz</strong> ou no <strong>5G do celular</strong> (hotspot 5 GHz ou cabo USB). Wi-Fi 2.4 GHz em eventos lotados deixa a câmera muito lenta.
                                    </p>
                                </div>

                                <div className="bg-white rounded-xl p-3 border border-amber-200/80 space-y-1">
                                    <p className="font-extrabold text-neutral-900 flex items-center gap-1.5">
                                        <Video size={14} className="text-sky-600 shrink-0" />
                                        3. Vídeos: use Proxy / 1080p
                                    </p>
                                    <p className="text-[11px] text-neutral-600 leading-snug">
                                        Vídeo 4K bruto pesa <strong>~60 MB por segundo</strong>! Para subir rápido via FTP, ative <strong>Gravação Proxy (MP4 leve)</strong> ou envie clipes curtos em <strong>Full HD 1080p</strong> (até 200 MB).
                                    </p>
                                </div>
                            </div>
                        </div>

                        {/* Bloco 3: Guia Rápido Câmera & FileZilla */}
                        <div className="bg-white border border-neutral-200 rounded-2xl p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="text-xs font-extrabold uppercase tracking-wider text-neutral-700">
                                    📖 Passo a passo por marca da câmera
                                </h3>
                                <div className="flex flex-wrap gap-1">
                                    {([
                                        { id: 'sony', label: 'Sony' },
                                        { id: 'canon', label: 'Canon' },
                                        { id: 'nikon', label: 'Nikon' },
                                        { id: 'fuji', label: 'Fujifilm' },
                                        { id: 'filezilla', label: 'FileZilla' },
                                    ] as const).map((g) => (
                                        <button
                                            key={g.id}
                                            type="button"
                                            onClick={() => setActiveGuide(g.id)}
                                            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                                                activeGuide === g.id
                                                    ? 'bg-slate-900 text-white'
                                                    : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
                                            }`}
                                        >
                                            {g.label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            <div className="text-xs text-neutral-700 bg-neutral-50 rounded-xl p-3.5 border border-neutral-100 leading-relaxed space-y-2">
                                {activeGuide === 'sony' && (
                                    <>
                                        <p>
                                            <strong>Sony (α7 IV, α7R V, α9, α1, FX3):</strong> Menu Rede → <em>Transferência/Remoto → Função Transferência FTP</em> → Config. Servidor → Host <code>{host}</code>, Porta <code>{port}</code>, Diretório <code>/</code>, <strong>Modo Passivo: Ligado</strong> → Login com Usuário e Senha acima.
                                        </p>
                                        <p className="text-[11px] text-neutral-600">
                                            ⚡ <strong>Dica Sony para voar:</strong> em <em>Alvo de Transf. FTP</em>, marque <strong>Somente JPEG</strong> (evite RAW) e, em <em>Qualidade de Imagem</em>, use <strong>JPEG M (Standard/Fine)</strong>. Para vídeos, ative <strong>Grav. Proxy: Ligado</strong> e envie o arquivo Proxy MP4!
                                        </p>
                                    </>
                                )}
                                {activeGuide === 'canon' && (
                                    <>
                                        <p>
                                            <strong>Canon (R5, R6, R6 II, R3, 1DX):</strong> Menu Rede → <em>Transferência FTP</em> → Nova configuração → Modo <strong>FTP</strong> ou <strong>FTPS</strong> → Endereço <code>{host}</code>, Porta <code>{port}</code>, <strong>Modo Passivo: Ativado</strong> → Pasta destino: <code>/</code> → Informe o Usuário e Senha acima.
                                        </p>
                                        <p className="text-[11px] text-neutral-600">
                                            ⚡ <strong>Dica Canon:</strong> grave em <strong>RAW + JPEG M/S2</strong> (enviando somente o JPEG pelo FTP) e ative <em>"Transferir imagens protegidas"</em> se quiser escolher na hora quais fotos subir!
                                        </p>
                                    </>
                                )}
                                {activeGuide === 'nikon' && (
                                    <>
                                        <p>
                                            <strong>Nikon (Z6 III, Z7 II, Z8, Z9, D6):</strong> Menu Rede → <em>Conectar ao servidor FTP</em> → Tipo <strong>FTP</strong> → Servidor <code>{host}</code>, Porta <code>{port}</code>, <strong>Modo PASV: Ligado</strong>, Pasta <code>/</code> → Login com Usuário e Senha acima.
                                        </p>
                                        <p className="text-[11px] text-neutral-600">
                                            ⚡ <strong>Dica Nikon:</strong> em <em>Opções de envio</em>, ative <strong>Enviar somente JPEG</strong> (tamanho Médio/Normal) para máxima velocidade na beira do campo.
                                        </p>
                                    </>
                                )}
                                {activeGuide === 'fuji' && (
                                    <>
                                        <p>
                                            <strong>Fujifilm (X-H2, X-H2S, GFX):</strong> Menu Rede → <em>Config. Transferência FTP</em> → Endereço <code>{host}</code>, Porta <code>{port}</code>, <strong>Modo Passivo: ON</strong>, Diretório <code>/</code> → Login com Usuário e Senha acima.
                                        </p>
                                        <p className="text-[11px] text-neutral-600">
                                            ⚡ <strong>Dica Fuji:</strong> selecione envio <strong>Somente JPEG</strong> (Normal/M) e Wi-Fi em banda <strong>5 GHz</strong> para enviar em poucos segundos.
                                        </p>
                                    </>
                                )}
                                {activeGuide === 'filezilla' && (
                                    <>
                                        <p>
                                            <strong>Teste no PC (FileZilla / WinSCP):</strong> Preencha <strong>Host:</strong> <code>{host}</code>, <strong>Usuário</strong>, <strong>Senha</strong> e <strong>Porta:</strong> <code>{port}</code> → clique em <em>Conexão Rápida</em> → arraste qualquer foto (<code>.JPG</code>) ou vídeo (<code>.MP4</code>) para o painel direito e em segundos aparece publicado neste evento!
                                        </p>
                                    </>
                                )}
                                <p className="text-[11px] text-neutral-500 pt-1.5 border-t border-neutral-200/70">
                                    💡 <strong>Vários eventos no mesmo fim de semana?</strong> Cada evento gera um usuário exclusivo — salve como <em>Perfil FTP 1, 2, 3</em> na câmera e alterne em 2 cliques sem risco de misturar eventos!
                                </p>
                            </div>
                        </div>

                        {/* Bloco 4: Monitor Ao Vivo dos Últimos Envios */}
                        {credential && (
                            <div className="bg-white border border-neutral-200 rounded-2xl overflow-hidden">
                                <div className="px-4 py-3 bg-neutral-50 border-b border-neutral-200 flex items-center justify-between">
                                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-neutral-700">
                                        📡 Últimos envios recebidos da câmera ({logs.length})
                                    </h3>
                                    <button
                                        type="button"
                                        onClick={() => loadStatus(true)}
                                        disabled={refreshingLogs}
                                        className="text-xs font-bold text-orange-600 hover:underline inline-flex items-center gap-1 disabled:opacity-50"
                                    >
                                        <RefreshCw size={12} className={refreshingLogs ? 'animate-spin' : ''} />
                                        Atualizar
                                    </button>
                                </div>

                                {logs.length === 0 ? (
                                    <div className="p-6 text-center text-xs text-neutral-500">
                                        Nenhuma foto recebida via ClicFast neste evento ainda. Assim que sua câmera enviar a primeira foto, o status aparecerá aqui em tempo real!
                                    </div>
                                ) : (
                                    <div className="divide-y divide-neutral-100 max-h-56 overflow-y-auto">
                                        {logs.map((log) => (
                                            <div key={log.id} className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs">
                                                <div className="min-w-0 flex items-center gap-2">
                                                    {log.status === 'published' && <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />}
                                                    {log.status === 'processing' && <Clock size={15} className="text-amber-500 shrink-0 animate-pulse" />}
                                                    {(log.status === 'failed' || log.status === 'rejected') && <AlertTriangle size={15} className="text-red-500 shrink-0" />}
                                                    <div className="min-w-0">
                                                        <p className="font-semibold text-neutral-800 truncate">{log.file_name}</p>
                                                        <p className="text-[11px] text-neutral-500">
                                                            {log.status === 'published'
                                                                ? `Publicada em ${((log.processing_ms || 0) / 1000).toFixed(1)}s${log.faces_indexed ? ` • ${log.faces_indexed} rosto(s) IA` : ''}`
                                                                : log.error_message || 'Processando...'}
                                                        </p>
                                                    </div>
                                                </div>
                                                <span className="text-[11px] text-neutral-400 shrink-0">
                                                    {formatTimeAgo(log.received_at)}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

export default ClicFastModal;
