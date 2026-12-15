import React, { useEffect, useState } from 'react';
import { Page, User } from '../types';
import api from '../services/api';
import Spinner from '../components/Spinner';
import { useToast } from '../contexts/ToastContext';
import { CheckCircle2, Download, Copy, Check, Lock, Sparkles, ArrowRight, ShieldCheck } from 'lucide-react';
import { trackPurchaseConversion } from '../utils/tracking';

interface OrderDeliveryPageProps {
    orderToken: string;
    currentUser: User | null;
    onClearCart: () => void;
    onNavigate: (page: Page) => void;
    onLoginSuccess?: (user: User) => void;
}

interface DeliveryPhoto {
    id: string;
    title: string;
    clean_url?: string | null;
    preview_url: string;
    thumb_url?: string;
    resolution?: string;
    price: number;
    media_type?: string;
    photographer_name: string;
}

interface OrderPayload {
    orderId: string;
    status: string;
    paid: boolean;
    customerName: string;
    customerEmail: string;
    paymentMethod: string;
    total: number;
    paidAt: string;
    canSetPassword: boolean;
    photos: DeliveryPhoto[];
}

const OrderDeliveryPage: React.FC<OrderDeliveryPageProps> = ({
    orderToken,
    currentUser,
    onClearCart,
    onNavigate,
    onLoginSuccess,
}) => {
    const { showToast } = useToast();
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [order, setOrder] = useState<OrderPayload | null>(null);

    const [downloadingId, setDownloadingId] = useState<string | null>(null);
    const [downloadingAll, setDownloadingAll] = useState(false);
    const [downloadedIds, setDownloadedIds] = useState<Set<string>>(new Set());
    const [copiedLink, setCopiedLink] = useState(false);

    // Senha opcional pós-compra (apenas se conta invisível recém-criada)
    const [optionalPassword, setOptionalPassword] = useState('');
    const [savingPassword, setSavingPassword] = useState(false);
    const [passwordSaved, setPasswordSaved] = useState(false);

    useEffect(() => {
        localStorage.removeItem('cartItems');
        localStorage.removeItem('appliedCoupon');
        onClearCart();
    }, [onClearCart]);

    useEffect(() => {
        let active = true;
        const loadOrder = async () => {
            try {
                setLoading(true);
                setError(null);
                const data = await api.getOrderByToken(orderToken);
                if (!active) return;
                setOrder(data);

                if (data.paid && data.total > 0) {
                    try {
                        trackPurchaseConversion(String(data.orderId), Number(data.total));
                    } catch { /* ignore tracking errors */ }
                }
            } catch (err: any) {
                if (!active) return;
                setError(err.message || 'Não foi possível localizar este pedido.');
            } finally {
                if (active) setLoading(false);
            }
        };
        if (orderToken) loadOrder();
        return () => { active = false; };
    }, [orderToken]);

    const triggerFileDownload = async (photo: DeliveryPhoto) => {
        const signedUrl = await api.getSecureDownloadUrlByOrderToken(photo.id, orderToken);
        const safeName = (photo.title || `fotoclic-${photo.id.slice(0, 8)}`).replace(/[^a-zA-Z0-9._-]/g, '_');
        const ext = photo.media_type === 'video' ? '.mp4' : '.jpg';

        try {
            const response = await fetch(signedUrl);
            const blob = await response.blob();
            const blobUrl = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = blobUrl;
            link.download = safeName.endsWith(ext) ? safeName : `${safeName}${ext}`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => window.URL.revokeObjectURL(blobUrl), 4000);
        } catch {
            // Fallback direto para dispositivos mobile com restrição de blob
            window.open(signedUrl, '_blank', 'noopener,noreferrer');
        }

        setDownloadedIds((prev) => new Set(prev).add(photo.id));
    };

    const handleDownloadSingle = async (photo: DeliveryPhoto) => {
        try {
            setDownloadingId(photo.id);
            await triggerFileDownload(photo);
            showToast(`Download iniciado: ${photo.title}`, 'success');
        } catch (err: any) {
            showToast(err.message || 'Erro ao gerar link de download.', 'error');
        } finally {
            setDownloadingId(null);
        }
    };

    const handleDownloadAll = async () => {
        if (!order || order.photos.length === 0) return;
        setDownloadingAll(true);
        let okCount = 0;
        for (const photo of order.photos) {
            try {
                setDownloadingId(photo.id);
                await triggerFileDownload(photo);
                okCount++;
                await new Promise((r) => setTimeout(r, 450));
            } catch {
                // continua tentando as demais fotos
            }
        }
        setDownloadingId(null);
        setDownloadingAll(false);
        if (okCount > 0) {
            showToast(`${okCount} de ${order.photos.length} arquivo(s) em 4K baixado(s)!`, 'success');
        } else {
            showToast('Toque em "Baixar 4K" em cada foto abaixo para salvar no seu celular.', 'info');
        }
    };

    const shareableUrl = typeof window !== 'undefined'
        ? `${window.location.origin}/pedido/${orderToken}`
        : `https://www.fotoclic.com.br/pedido/${orderToken}`;

    const handleCopyLink = () => {
        navigator.clipboard.writeText(shareableUrl);
        setCopiedLink(true);
        showToast('Link permanente de download copiado!', 'success');
        setTimeout(() => setCopiedLink(false), 3000);
    };

    const handleSetOptionalPassword = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!optionalPassword || optionalPassword.length < 6) {
            showToast('Escolha uma senha com pelo menos 6 caracteres.', 'error');
            return;
        }
        try {
            setSavingPassword(true);
            const res = await api.setGuestAccountPassword(orderToken, optionalPassword);
            setPasswordSaved(true);
            showToast('Senha criada! Sua conta FotoClic já está pronta.', 'success');

            if (res.email && onLoginSuccess) {
                try {
                    const loggedUser = await api.login(res.email, optionalPassword);
                    if (loggedUser) onLoginSuccess(loggedUser);
                } catch { /* se login automático falhar, senha já está salva */ }
            }
        } catch (err: any) {
            showToast(err.message || 'Não foi possível criar sua senha.', 'error');
        } finally {
            setSavingPassword(false);
        }
    };

    if (loading) {
        return (
            <div className="min-h-[70vh] flex items-center justify-center bg-neutral-50">
                <Spinner size="lg" fullHeight={true} label="Preparando suas fotos em alta resolução..." />
            </div>
        );
    }

    if (error || !order) {
        return (
            <div className="min-h-[70vh] flex items-center justify-center bg-neutral-50 p-6">
                <div className="bg-white rounded-3xl border border-neutral-200 p-8 max-w-md w-full text-center shadow-sm">
                    <h1 className="text-xl font-bold text-neutral-900 mb-2">Link de pedido indisponível</h1>
                    <p className="text-sm text-neutral-500 mb-6">{error || 'Não encontramos este pedido.'}</p>
                    <button
                        onClick={() => onNavigate({ name: 'home' })}
                        className="px-6 py-3 rounded-xl bg-primary text-white font-bold text-sm hover:bg-primary-dark"
                    >
                        Voltar para o FotoClic
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="bg-neutral-50 min-h-screen py-8 sm:py-12">
            <div className="container mx-auto px-4 sm:px-6 max-w-4xl space-y-6">
                {/* Banner Celebratório */}
                <div className="bg-slate-900 text-white rounded-3xl p-6 sm:p-8 shadow-lg border border-slate-800 text-center">
                    <div className="inline-flex items-center justify-center w-14 h-14 rounded-2xl bg-emerald-500/20 border border-emerald-400/30 text-emerald-400 mb-4">
                        <CheckCircle2 size={32} />
                    </div>
                    <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 mb-3 block mx-auto w-fit">
                        <Sparkles size={13} /> {order.paid ? `Pagamento Confirmado (${order.paymentMethod})` : `Pedido #${order.orderId} (${order.paymentMethod})`}
                    </div>
                    <h1 className="text-2xl sm:text-3xl font-display font-extrabold tracking-tight">
                        {order.paid
                            ? `Suas fotos em 4K estão prontas, ${order.customerName.split(' ')[0]}!`
                            : `Aguardando confirmação do pagamento, ${order.customerName.split(' ')[0]}`}
                    </h1>
                    <p className="text-sm text-slate-300 mt-2 max-w-xl mx-auto">
                        Pedido <strong>#{order.orderId}</strong> aprovado • Também enviamos este link direto sem senha para{' '}
                        <strong className="text-white">{order.customerEmail}</strong>.
                    </p>

                    {order.photos.length > 0 && (
                        <div className="mt-6 flex flex-col sm:flex-row items-center justify-center gap-3">
                            <button
                                onClick={handleDownloadAll}
                                disabled={downloadingAll}
                                className="w-full sm:w-auto px-7 py-4 rounded-2xl bg-emerald-500 hover:bg-emerald-600 text-white font-extrabold text-base shadow-lg shadow-emerald-500/25 flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-60"
                            >
                                {downloadingAll ? (
                                    <><Spinner size="sm" /> Baixando fotos em 4K...</>
                                ) : (
                                    <><Download size={20} /> Baixar {order.photos.length === 1 ? 'Minha Foto em 4K' : `Todas as ${order.photos.length} Fotos em 4K`}</>
                                )}
                            </button>

                            <button
                                onClick={handleCopyLink}
                                className="w-full sm:w-auto px-5 py-4 rounded-2xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-sm border border-slate-700 flex items-center justify-center gap-2 transition-colors"
                            >
                                {copiedLink ? <Check size={17} className="text-emerald-400" /> : <Copy size={17} />}
                                {copiedLink ? 'Link Copiado!' : 'Copiar Link de Download'}
                            </button>
                        </div>
                    )}
                </div>

                {/* Grade das Fotos Compradas com Botão Individual 4K */}
                {!order.paid ? (
                    <div className="bg-amber-50 border border-amber-200 rounded-2xl p-6 text-center">
                        <p className="font-bold text-amber-900">Aguardando confirmação do pagamento</p>
                        <p className="text-xs text-amber-800 mt-1">Assim que o banco confirmar, atualize esta página para liberar seus downloads.</p>
                    </div>
                ) : (
                    <div className="bg-white rounded-3xl border border-neutral-200 p-5 sm:p-6 shadow-sm">
                        <div className="flex items-center justify-between mb-4">
                            <h2 className="text-base font-bold text-neutral-900">
                                Arquivos Liberados ({order.photos.length})
                            </h2>
                            <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-full">
                                Originais sem marca d'água
                            </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {order.photos.map((photo) => {
                                const isThisDownloading = downloadingId === photo.id;
                                const wasDownloaded = downloadedIds.has(photo.id);
                                return (
                                    <div
                                        key={photo.id}
                                        className="border border-neutral-200 rounded-2xl overflow-hidden bg-neutral-50/50 flex flex-col"
                                    >
                                        <div className="aspect-[4/3] bg-neutral-200 overflow-hidden relative">
                                            <img
                                                src={photo.clean_url || photo.preview_url || photo.thumb_url}
                                                alt={photo.title}
                                                className="w-full h-full object-cover"
                                            />
                                            {wasDownloaded && (
                                                <span className="absolute top-2.5 right-2.5 px-2.5 py-1 rounded-full bg-emerald-600 text-white text-[11px] font-bold shadow-sm">
                                                    ✓ Baixada
                                                </span>
                                            )}
                                        </div>
                                        <div className="p-4 flex items-center justify-between gap-3 mt-auto bg-white">
                                            <div className="min-w-0">
                                                <p className="text-sm font-bold text-neutral-900 truncate" title={photo.title}>
                                                    {photo.title}
                                                </p>
                                                <p className="text-xs text-neutral-500 truncate">
                                                    📸 {photo.photographer_name} {photo.resolution ? `• ${photo.resolution}` : ''}
                                                </p>
                                            </div>
                                            <button
                                                onClick={() => handleDownloadSingle(photo)}
                                                disabled={isThisDownloading}
                                                className="shrink-0 px-4 py-2.5 rounded-xl bg-neutral-900 hover:bg-neutral-800 text-white text-xs font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                                            >
                                                {isThisDownloading ? <Spinner size="sm" /> : <Download size={15} />}
                                                {isThisDownloading ? 'Gerando...' : 'Baixar 4K'}
                                            </button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* Convite Opcional Pós-Compra para Criar Senha (não bloqueia nada!) */}
                {order.paid && order.canSetPassword && !currentUser && !passwordSaved && (
                    <div className="bg-white rounded-3xl border border-neutral-200 p-5 sm:p-6 shadow-sm">
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                            <div className="space-y-1">
                                <div className="inline-flex items-center gap-1.5 text-xs font-bold text-orange-700 bg-orange-50 px-2.5 py-0.5 rounded-full">
                                    <Lock size={12} /> Opcional — 10 segundos
                                </div>
                                <h3 className="text-base font-bold text-neutral-900">
                                    Quer acessar suas fotos quando quiser em "Minhas Compras"?
                                </h3>
                                <p className="text-xs text-neutral-500">
                                    Já guardamos sua compra no e-mail <strong>{order.customerEmail}</strong>. Se quiser, defina uma senha agora (ou use sempre o link enviado por e-mail).
                                </p>
                            </div>

                            <form onSubmit={handleSetOptionalPassword} className="flex flex-col sm:flex-row gap-2 shrink-0">
                                <input
                                    type="password"
                                    minLength={6}
                                    value={optionalPassword}
                                    onChange={(e) => setOptionalPassword(e.target.value)}
                                    placeholder="Criar senha (mín. 6 dígitos)"
                                    className="px-3.5 py-2.5 text-sm border border-neutral-300 rounded-xl focus:outline-none focus:border-primary"
                                    required
                                />
                                <button
                                    type="submit"
                                    disabled={savingPassword}
                                    className="px-5 py-2.5 rounded-xl bg-primary hover:bg-primary-dark text-white text-sm font-bold disabled:opacity-50 whitespace-nowrap"
                                >
                                    {savingPassword ? 'Salvando...' : 'Criar Senha'}
                                </button>
                            </form>
                        </div>
                    </div>
                )}

                {/* Link Permanente + Continuar Explorando */}
                <div className="bg-neutral-100 rounded-2xl border border-neutral-200 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-neutral-600">
                    <div className="flex items-center gap-2">
                        <ShieldCheck size={16} className="text-emerald-600 shrink-0" />
                        <span>Este link exclusivo permanece ativo por 90 dias para você baixar novamente em qualquer aparelho.</span>
                    </div>
                    <button
                        onClick={() => onNavigate(currentUser ? { name: 'customer-dashboard' } : { name: 'home' })}
                        className="shrink-0 inline-flex items-center gap-1 font-bold text-neutral-900 hover:text-primary"
                    >
                        {currentUser ? 'Ir para Minhas Compras' : 'Voltar ao FotoClic'} <ArrowRight size={14} />
                    </button>
                </div>
            </div>
        </div>
    );
};

export default OrderDeliveryPage;
