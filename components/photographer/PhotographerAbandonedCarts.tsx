import React, { useEffect, useState } from 'react';
import { User, AbandonedCart, Coupon } from '../../types';
import api from '../../services/api';
import Spinner from '../Spinner';
import Toast from '../Toast';
import Modal from '../Modal';

interface PhotographerAbandonedCartsProps {
    user: User;
    setView: (view: any) => void;
}

const EmailIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="4" width="20" height="16" rx="2"></rect><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"></path></svg>;
const WhatsAppIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" fill="currentColor" viewBox="0 0 16 16"><path d="M13.601 2.326A7.854 7.854 0 0 0 7.994 0C3.627 0 .068 3.558.064 7.926c0 1.399.366 2.76 1.057 3.965L0 16l4.204-1.102a7.933 7.933 0 0 0 3.79.965h.004c4.368 0 7.926-3.558 7.93-7.93A7.898 7.898 0 0 0 13.6 2.326zM7.994 14.521a6.573 6.573 0 0 1-3.356-.92l-.24-.144-2.494.654.666-2.433-.156-.251a6.56 6.56 0 0 1-1.007-3.505c0-3.626 2.957-6.584 6.591-6.584a6.56 6.56 0 0 1 4.66 1.931 6.557 6.557 0 0 1 1.928 4.66c-.004 3.639-2.961 6.592-6.592 6.592zm3.615-4.934c-.197-.099-1.17-.578-1.353-.646-.182-.065-.315-.099-.445.099-.133.197-.513.646-.627.775-.114.133-.232.148-.43.05-.197-.1-.836-.308-1.592-.985-.59-.525-.985-1.175-1.103-1.372-.114-.198-.011-.304.088-.403.087-.088.197-.232.296-.346.1-.114.133-.198.198-.33.065-.134.034-.248-.015-.347-.05-.099-.445-1.076-.612-1.47-.16-.389-.323-.335-.445-.34-.114-.007-.247-.007-.38-.007a.729.729 0 0 0-.529.247c-.182.198-.691.677-.691 1.654 0 .977.71 1.916.81 2.049.098.133 1.394 2.132 3.383 2.992.47.205.84.326 1.129.418.475.152.904.129 1.246.08.38-.058 1.171-.48 1.338-.943.164-.464.164-.86.114-.943-.049-.084-.182-.133-.38-.232z" /></svg>;
const TagIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20.59 13.41l-7.17 7.17a2 2 0 0 1-2.83 0L2 12V2h10l8.59 8.59a2 2 0 0 1 0 2.82z"></path><line x1="7" y1="7" x2="7.01" y2="7"></line></svg>;
const CartIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" className="text-neutral-300 mb-4"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg>;
const CheckCircle = () => <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>;
const XCircle = () => <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>;
const ChevronDown = () => <svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 12 15 18 9"></polyline></svg>;
const EyeIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"></path><circle cx="12" cy="12" r="3"></circle></svg>;
const ClockIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>;

const formatCartDateTime = (dateValue?: string): string => {
    if (!dateValue) return '';
    const parsed = new Date(dateValue);
    if (isNaN(parsed.getTime())) return '';
    const datePart = parsed.toLocaleDateString('pt-BR');
    const timePart = parsed.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    return `${datePart} às ${timePart}`;
};

type CartStatus = 'pending' | 'recovered' | 'contacted' | 'converted' | 'lost';

const PhotographerAbandonedCarts: React.FC<PhotographerAbandonedCartsProps> = ({ user, setView }) => {
    const [carts, setCarts] = useState<AbandonedCart[]>([]);
    const [loading, setLoading] = useState(true);
    const [notification, setNotification] = useState<{ message: string, type: 'success' | 'info' | 'error' } | null>(null);

    // Coupon Modal State
    const [isCouponModalOpen, setIsCouponModalOpen] = useState(false);
    const [loadingCoupons, setLoadingCoupons] = useState(false);
    const [availableCoupons, setAvailableCoupons] = useState<Coupon[]>([]);
    const [selectedCart, setSelectedCart] = useState<AbandonedCart | null>(null);
    const [openStatusDropdown, setOpenStatusDropdown] = useState<string | null>(null);

    // Photo Preview Modal State (Lightbox de fotos do carrinho)
    const [viewingCart, setViewingCart] = useState<AbandonedCart | null>(null);
    const [viewingItemIndex, setViewingItemIndex] = useState<number>(0);

    const handleOpenPhotoViewer = (cart: AbandonedCart, initialIndex = 0) => {
        if (!cart.items || cart.items.length === 0) return;
        setViewingCart(cart);
        setViewingItemIndex(Math.min(initialIndex, cart.items.length - 1));
    };

    const handleClosePhotoViewer = () => {
        setViewingCart(null);
        setViewingItemIndex(0);
    };

    useEffect(() => {
        if (!viewingCart) return;
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                handleClosePhotoViewer();
            } else if (e.key === 'ArrowRight') {
                setViewingItemIndex(prev => (prev + 1) % viewingCart.items.length);
            } else if (e.key === 'ArrowLeft') {
                setViewingItemIndex(prev => (prev - 1 + viewingCart.items.length) % viewingCart.items.length);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [viewingCart]);

    useEffect(() => {
        const fetchCarts = async () => {
            try {
                setLoading(true);
                const data = await api.getAbandonedCartsByPhotographerId(user.id);
                // Ensure status is valid
                const validCarts = data.map((c: any) => ({
                    ...c,
                    status: c.status && ['pending', 'contacted', 'converted', 'lost'].includes(c.status) ? c.status : 'pending'
                }));
                setCarts(validCarts);
            } catch (error) {
                console.error("Failed to fetch abandoned carts", error);
            } finally {
                setLoading(false);
            }
        };
        fetchCarts();
    }, [user.id]);

    const buildMessage = (cart: AbandonedCart, type: 'email_subject' | 'email_body' | 'whatsapp_text' | 'congrats_text') => {
        const templates = user.communication_templates?.abandoned_cart || {
            email_subject: "Você esqueceu algo especial no FotoClic!",
            email_body: "Olá {{nome_cliente}},\n\nNotamos que você deixou algumas fotos incríveis no seu carrinho:\n\n{{lista_fotos}}\n\nElas ainda estão esperando por você. Clique aqui para finalizar sua compra!\n\nAtenciosamente,\n{{nome_fotografo}}",
            whatsapp_text: cart.isPixPending
                ? "Olá {{nome_cliente}}, aqui é {{nome_fotografo}} da FotoClic! \n\nVi que você chegou a gerar o PIX para suas fotos: \n{{lista_fotos}} \n\nPrecisa de um novo código PIX ou alguma ajuda para concluir e baixar em 4K?"
                : "Olá {{nome_cliente}}, aqui é {{nome_fotografo}} da FotoClic! \n\nVi que você deixou algumas fotos no seu carrinho: \n{{lista_fotos}} \n\nElas estão incríveis! Gostaria de alguma ajuda para finalizar sua compra?"
        };

        const congrats_text = "Olá {{nome_cliente}}, aqui é {{nome_fotografo}}! Muito obrigado pela sua compra! Espero que você ame as fotos tanto quanto eu amei tirá-las. 📸❤️";

        let text = type === 'congrats_text' ? congrats_text : (templates[type as keyof typeof templates] || "");
        
        const rawTotal = cart.items.reduce((acc, item) => acc + item.price, 0);
        let discountAmount = 0;
        const rules = user.bulkDiscountRules || [];
        
        const qty = cart.items.length;
        let appliedRule = null;

        if (qty >= 2 && qty <= 4) {
            appliedRule = rules.find(r => r.minQuantity === 2) || null;
        } else if (qty >= 5 && qty <= 9) {
            appliedRule = rules.find(r => r.minQuantity === 5) || null;
        } else if (qty >= 10) {
            appliedRule = rules.find(r => r.minQuantity === 10) || null;
        }

        if (appliedRule) discountAmount = rawTotal * (appliedRule.discountPercent / 100);
        const totalValue = rawTotal - discountAmount;

        const itemsList = cart.items.map(i => `- ${i.title}`).join('\n');
        
        text = text.replace(/{{nome_cliente}}/g, cart.userName);
        text = text.replace(/{{lista_fotos}}/g, itemsList);
        text = text.replace(/{{nome_fotografo}}/g, user.name);
        text = text.replace(/{{valor_total}}/g, `R$ ${totalValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`);
        text = text.replace(/{{link_carrinho}}/g, "https://fotoclic.app/cart");
        
        return text;
    };

    const updateCartStatus = (cartId: string, status: CartStatus) => {
        setCarts(prev => prev.map(c => c.id === cartId ? { ...c, status } : c));
        setOpenStatusDropdown(null);
        setNotification({ message: `Status atualizado para ${getStatusName(status)}`, type: 'success' });
        // Em um sistema real, aqui você faria uma chamada para a API salvar o novo status
        // api.updateCartStatus(cartId, status);
    };

    const handleWhatsAppContact = (cart: AbandonedCart, type: 'recover' | 'congrats' = 'recover') => {
        if (!cart.userPhone) {
            setNotification({ message: 'Este cliente não cadastrou telefone.', type: 'error' });
            return;
        }

        const cleanPhone = cart.userPhone.replace(/\D/g, '');
        const text = encodeURIComponent(buildMessage(cart, type === 'recover' ? 'whatsapp_text' : 'congrats_text'));

        window.open(`https://wa.me/55${cleanPhone}?text=${text}`, '_blank');
        
        if (type === 'recover' && cart.status === 'pending') {
            updateCartStatus(cart.id, 'contacted');
        }
    };

    const handleOpenCouponModal = async (cart: AbandonedCart) => {
        setSelectedCart(cart);
        setIsCouponModalOpen(true);
        setLoadingCoupons(true);
        try {
            const data = await api.getCouponsByPhotographerId(user.id);
            setAvailableCoupons(data.filter(c => c.is_active));
        } catch (error) {
            setNotification({ message: 'Erro ao buscar cupons.', type: 'error' });
        } finally {
            setLoadingCoupons(false);
        }
    };

    const handleSelectCoupon = (coupon: Coupon) => {
        if (!selectedCart) return;

        const itemsList = selectedCart.items.map(i => `- ${i.title}`).join('\n');
        const subject = encodeURIComponent(`Um presente para você: ${coupon.discount_percent}% OFF!`);
        const body = encodeURIComponent(`Olá ${selectedCart.userName},\n\nVi que você deixou algumas fotos no carrinho:\n\n${itemsList}\n\nQuero te ajudar a finalizar essa compra. Use o cupom abaixo para ganhar ${coupon.discount_percent}% de desconto:\n\nCÓDIGO: ${coupon.code}\n\nEste cupom expira em ${new Date(coupon.expiration_date).toLocaleDateString('pt-BR')}.\n\nEspero que aproveite!\n\nAtenciosamente,\n${user.name}`);

        window.open(`mailto:${selectedCart.userEmail}?subject=${subject}&body=${body}`, '_blank');

        setNotification({ message: `Cupom ${coupon.code} enviado para o cliente!`, type: 'success' });
        if (selectedCart.status === 'pending') {
            updateCartStatus(selectedCart.id, 'contacted');
        }
        setIsCouponModalOpen(false);
        setSelectedCart(null);
    };

    const getStatusColor = (status: CartStatus) => {
        switch (status) {
            case 'pending': return 'bg-yellow-100 text-yellow-800 border-yellow-200';
            case 'recovered': return 'bg-emerald-100 text-emerald-800 border-emerald-200';
            case 'contacted': return 'bg-blue-100 text-blue-800 border-blue-200';
            case 'converted': return 'bg-green-100 text-green-800 border-green-200';
            case 'lost': return 'bg-neutral-100 text-neutral-600 border-neutral-200';
            default: return 'bg-neutral-100 text-neutral-800 border-neutral-200';
        }
    };

    const getStatusName = (status: CartStatus) => {
        switch (status) {
            case 'pending': return '⏳ Pendente';
            case 'recovered': return '✅ Recuperado';
            case 'contacted': return '💬 Contactado';
            case 'converted': return '🎉 Convertido';
            case 'lost': return '❌ Perdido';
            default: return status;
        }
    };

    if (loading) return <Spinner size="lg" fullHeight={true} label="Carregando carrinhos abandonados..." />;

    return (
        <div className="pb-20">
            <div className="mb-6">
                <h1 className="text-3xl font-display font-bold text-primary-dark">Funil de Vendas</h1>
                <p className="text-neutral-600 mt-1">Gerencie carrinhos abandonados, envie ofertas e feche mais negócios.</p>
            </div>

            <div className="bg-white rounded-lg shadow-md overflow-hidden">
                {carts.length === 0 ? (
                    <div className="text-center py-16">
                        <div className="flex justify-center">
                            <CartIcon />
                        </div>
                        <h3 className="text-lg font-medium text-neutral-900">Nenhum carrinho abandonado</h3>
                        <p className="text-neutral-500">Ótima notícia! Seus clientes estão finalizando as compras.</p>
                    </div>
                ) : (
                    <>
                    {/* Mobile cards */}
                    <div className="md:hidden divide-y divide-neutral-100">
                        {carts.map((cart) => {
                            const rawTotal = cart.items.reduce((acc, item) => acc + item.price, 0);
                            const discountAmount = 0; // Simplified for UI
                            const totalValue = rawTotal - discountAmount;

                            return (
                                <div key={cart.id} className="p-4 bg-white relative">
                                    <div className="flex items-start justify-between mb-3">
                                        <div>
                                            <div className="flex flex-wrap items-center gap-1.5">
                                                <p className="font-semibold text-neutral-800 text-lg">{cart.userName}</p>
                                                {cart.isPixPending && (
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-orange-100 text-orange-800 border border-orange-300">
                                                        🔥 PIX Pendente
                                                    </span>
                                                )}
                                            </div>
                                            {cart.userPhone && <p className="text-xs text-neutral-500 mt-0.5">📱 {cart.userPhone}</p>}
                                        </div>
                                        
                                        <div className="relative">
                                            <button 
                                                onClick={() => setOpenStatusDropdown(openStatusDropdown === cart.id ? null : cart.id)}
                                                className={`px-3 py-1.5 text-xs font-bold rounded-full flex items-center gap-1 border ${getStatusColor(cart.status)} transition-colors hover:opacity-80`}
                                            >
                                                {getStatusName(cart.status)}
                                                <ChevronDown />
                                            </button>
                                            
                                            {openStatusDropdown === cart.id && (
                                                <div className="absolute right-0 mt-2 w-40 bg-white rounded-lg shadow-xl border border-neutral-100 z-50 overflow-hidden">
                                                    {(['pending', 'contacted', 'converted', 'lost'] as CartStatus[]).map(st => (
                                                        <button 
                                                            key={st}
                                                            onClick={() => updateCartStatus(cart.id, st)}
                                                            className="w-full text-left px-4 py-2 text-sm hover:bg-neutral-50 flex items-center gap-2 transition-colors"
                                                        >
                                                            <div className={`w-2 h-2 rounded-full ${getStatusColor(st).split(' ')[0]}`}></div>
                                                            {getStatusName(st).replace(/[^a-zA-ZÀ-ÿ\s]/g, '').trim()}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                    
                                    <div className="flex items-center justify-between mb-4 bg-neutral-50 p-3 rounded-lg border border-neutral-100">
                                        <button
                                            type="button"
                                            onClick={() => handleOpenPhotoViewer(cart, 0)}
                                            className="flex items-center gap-2.5 text-left group cursor-pointer"
                                            title="Clique para ver as fotos em tamanho grande"
                                        >
                                            <div className="flex -space-x-2">
                                                {cart.items.slice(0, 3).map((item, i) => (
                                                    <img
                                                        key={i}
                                                        src={item.preview_url}
                                                        alt={item.title || 'Foto no carrinho'}
                                                        className="inline-block h-10 w-10 rounded-lg ring-2 ring-white object-cover shadow-xs group-hover:scale-105 transition-transform"
                                                    />
                                                ))}
                                                {cart.items.length > 3 && (
                                                    <span className="inline-flex items-center justify-center h-10 w-10 rounded-lg ring-2 ring-white bg-neutral-800 text-white text-xs font-bold">
                                                        +{cart.items.length - 3}
                                                    </span>
                                                )}
                                            </div>
                                            <div>
                                                <span className="text-xs font-bold text-primary-dark flex items-center gap-1 group-hover:underline">
                                                    <EyeIcon />
                                                    Ver {cart.items.length} foto{cart.items.length !== 1 ? 's' : ''}
                                                </span>
                                                <span className="text-[11px] text-neutral-500 flex items-center gap-1 mt-0.5">
                                                    <ClockIcon />
                                                    {formatCartDateTime(cart.date)}
                                                </span>
                                            </div>
                                        </button>
                                        <div className="text-right shrink-0">
                                            <p className="text-[10px] text-neutral-400 uppercase font-bold tracking-wider mb-0.5">Potencial</p>
                                            <p className="font-bold text-green-600">R$ {totalValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}</p>
                                        </div>
                                    </div>
                                    
                                    {/* Action Buttons based on status */}
                                    <div className="flex items-center gap-2">
                                        {cart.status !== 'converted' && cart.status !== 'lost' && (
                                            <>
                                                <button
                                                    onClick={() => handleWhatsAppContact(cart, 'recover')}
                                                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 text-xs font-bold text-white bg-[#25D366] rounded-lg hover:bg-[#20bd5a] shadow-sm transition-colors"
                                                >
                                                    <WhatsAppIcon /> Abordar
                                                </button>
                                                <button
                                                    onClick={() => handleOpenCouponModal(cart)}
                                                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 text-xs font-bold text-secondary-dark bg-secondary/10 rounded-lg hover:bg-secondary/20 transition-colors"
                                                >
                                                    <TagIcon /> Cupom
                                                </button>
                                            </>
                                        )}
                                        
                                        {cart.status === 'converted' && (
                                            <button
                                                onClick={() => handleWhatsAppContact(cart, 'congrats')}
                                                className="w-full flex items-center justify-center gap-1.5 py-2.5 text-xs font-bold text-green-700 bg-green-100 rounded-lg hover:bg-green-200 transition-colors border border-green-200"
                                            >
                                                <CheckCircle /> Agradecer Compra
                                            </button>
                                        )}
                                        
                                        {cart.status === 'lost' && (
                                            <button
                                                onClick={() => updateCartStatus(cart.id, 'pending')}
                                                className="w-full flex items-center justify-center gap-1.5 py-2.5 text-xs font-bold text-neutral-600 bg-neutral-100 rounded-lg hover:bg-neutral-200 transition-colors"
                                            >
                                                Reativar Oportunidade
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {/* Desktop table */}
                    <div className="hidden md:block overflow-x-auto min-h-[400px]">
                        <table className="w-full min-w-[900px]">
                            <thead className="bg-neutral-50 border-b border-neutral-200">
                                <tr>
                                    <th className="p-4 text-left text-xs font-bold text-neutral-500 uppercase tracking-wider">Status</th>
                                    <th className="p-4 text-left text-xs font-bold text-neutral-500 uppercase tracking-wider">Cliente</th>
                                    <th className="p-4 text-center text-xs font-bold text-neutral-500 uppercase tracking-wider">Itens</th>
                                    <th className="p-4 text-right text-xs font-bold text-neutral-500 uppercase tracking-wider">Potencial</th>
                                    <th className="p-4 text-right text-xs font-bold text-neutral-500 uppercase tracking-wider">Ações Estratégicas</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-neutral-100">
                                {carts.map((cart) => {
                                    const rawTotal = cart.items.reduce((acc, item) => acc + item.price, 0);
                                    const totalValue = rawTotal; // Simplified

                                    return (
                                        <tr key={cart.id} className="bg-white hover:bg-neutral-50 transition-colors group">
                                            <td className="p-4 w-48 relative">
                                                <button 
                                                    onClick={() => setOpenStatusDropdown(openStatusDropdown === cart.id ? null : cart.id)}
                                                    className={`w-full px-3 py-1.5 text-xs font-bold rounded-lg flex items-center justify-between border ${getStatusColor(cart.status)} transition-colors hover:shadow-sm`}
                                                >
                                                    {getStatusName(cart.status)}
                                                    <ChevronDown />
                                                </button>
                                                
                                                {openStatusDropdown === cart.id && (
                                                    <div className="absolute top-14 left-4 w-40 bg-white rounded-lg shadow-xl border border-neutral-100 z-50 overflow-hidden">
                                                        {(['pending', 'contacted', 'converted', 'lost'] as CartStatus[]).map(st => (
                                                            <button 
                                                                key={st}
                                                                onClick={() => updateCartStatus(cart.id, st)}
                                                                className="w-full text-left px-4 py-2.5 text-sm hover:bg-neutral-50 flex items-center gap-2 transition-colors border-l-2 border-transparent hover:border-primary"
                                                            >
                                                                <div className={`w-2 h-2 rounded-full ${getStatusColor(st).split(' ')[0]}`}></div>
                                                                {getStatusName(st).replace(/[^a-zA-ZÀ-ÿ\s]/g, '').trim()}
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </td>
                                            
                                            <td className="p-4">
                                                <div className="flex items-center gap-3">
                                                    <div className="w-10 h-10 rounded-full bg-primary/10 flex items-center justify-center text-primary font-bold">
                                                        {cart.userName.charAt(0).toUpperCase()}
                                                    </div>
                                                    <div>
                                                        <div className="flex items-center gap-2">
                                                            <span className="font-bold text-neutral-800">{cart.userName}</span>
                                                            {cart.isPixPending && (
                                                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-orange-100 text-orange-800 border border-orange-300">
                                                                    🔥 PIX Pendente
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div className="text-xs text-neutral-500">{cart.userEmail}</div>
                                                        {cart.userPhone && (
                                                            <div className="text-[10px] font-medium text-neutral-400 mt-0.5">
                                                                📱 {cart.userPhone}
                                                            </div>
                                                        )}
                                                    </div>
                                                </div>
                                            </td>
                                            
                                            <td className="p-4 text-center">
                                                <div className="flex flex-col items-center justify-center gap-1.5">
                                                    <div className="flex items-center justify-center -space-x-2">
                                                        {cart.items.slice(0, 3).map((item, i) => (
                                                            <button
                                                                key={item.photo_id || i}
                                                                type="button"
                                                                onClick={() => handleOpenPhotoViewer(cart, i)}
                                                                title={`Ampliar: ${item.title || 'Foto'}`}
                                                                className="relative inline-block h-11 w-11 rounded-lg ring-2 ring-white overflow-hidden shadow-sm hover:z-10 hover:scale-110 transition-transform cursor-pointer bg-neutral-100"
                                                            >
                                                                <img
                                                                    src={item.preview_url}
                                                                    alt={item.title || 'item'}
                                                                    className="w-full h-full object-cover"
                                                                />
                                                            </button>
                                                        ))}
                                                        {cart.items.length > 3 && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleOpenPhotoViewer(cart, 3)}
                                                                title={`Ver todas as ${cart.items.length} fotos`}
                                                                className="inline-flex items-center justify-center h-11 w-11 rounded-lg ring-2 ring-white bg-neutral-900 text-white text-xs font-bold shadow-sm hover:scale-105 transition-transform cursor-pointer"
                                                            >
                                                                +{cart.items.length - 3}
                                                            </button>
                                                        )}
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleOpenPhotoViewer(cart, 0)}
                                                        className="inline-flex items-center gap-1 text-xs font-semibold text-primary-dark bg-primary/10 hover:bg-primary/20 px-2.5 py-0.5 rounded-full transition-colors cursor-pointer"
                                                    >
                                                        <EyeIcon />
                                                        <span>Ver {cart.items.length} foto{cart.items.length !== 1 ? 's' : ''}</span>
                                                    </button>
                                                </div>
                                            </td>
                                            
                                            <td className="p-4 text-right">
                                                <span className="font-display font-bold text-lg text-green-600 block">
                                                    R$ {totalValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                                </span>
                                                <div className="inline-flex items-center justify-end gap-1 text-[11px] font-medium text-neutral-500 mt-0.5">
                                                    <ClockIcon />
                                                    <span>{formatCartDateTime(cart.date)}</span>
                                                </div>
                                            </td>
                                            
                                            <td className="p-4">
                                                <div className="flex justify-end gap-2">
                                                    {cart.status !== 'converted' && cart.status !== 'lost' && (
                                                        <>
                                                            <button
                                                                onClick={() => handleWhatsAppContact(cart, 'recover')}
                                                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-[#25D366] rounded-lg hover:bg-[#20bd5a] shadow-sm transition-all hover:-translate-y-0.5"
                                                                title="Abordar no WhatsApp"
                                                            >
                                                                <WhatsAppIcon /> Abordar
                                                            </button>
                                                            <button
                                                                onClick={() => handleOpenCouponModal(cart)}
                                                                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-secondary-dark bg-secondary/10 rounded-lg hover:bg-secondary/20 transition-all hover:-translate-y-0.5"
                                                                title="Enviar Cupom de Desconto"
                                                            >
                                                                <TagIcon /> Cupom
                                                            </button>
                                                            <a
                                                                href={`mailto:${cart.userEmail}?subject=${encodeURIComponent(buildMessage(cart, 'email_subject'))}&body=${encodeURIComponent(buildMessage(cart, 'email_body'))}`}
                                                                target="_blank" rel="noopener noreferrer"
                                                                onClick={() => updateCartStatus(cart.id, 'contacted')}
                                                                className="flex items-center justify-center w-8 h-8 text-neutral-400 bg-neutral-50 rounded-lg hover:bg-primary/10 hover:text-primary transition-colors"
                                                                title="Enviar E-mail"
                                                            >
                                                                <EmailIcon />
                                                            </a>
                                                        </>
                                                    )}
                                                    
                                                    {cart.status === 'converted' && (
                                                        <button
                                                            onClick={() => handleWhatsAppContact(cart, 'congrats')}
                                                            className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-green-700 bg-green-100 rounded-lg hover:bg-green-200 transition-colors border border-green-200"
                                                        >
                                                            <CheckCircle /> Agradecer
                                                        </button>
                                                    )}
                                                    
                                                    {cart.status === 'lost' && (
                                                        <button
                                                            onClick={() => updateCartStatus(cart.id, 'pending')}
                                                            className="flex items-center gap-1.5 px-4 py-1.5 text-xs font-bold text-neutral-600 bg-neutral-100 rounded-lg hover:bg-neutral-200 transition-colors"
                                                        >
                                                            Reativar
                                                        </button>
                                                    )}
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

            {/* Modal de Seleção de Cupom */}
            <Modal
                isOpen={isCouponModalOpen}
                onClose={() => setIsCouponModalOpen(false)}
                title="🎁 Enviar Presente"
                size="md"
            >
                <div>
                    {loadingCoupons ? (
                        <div className="flex justify-center py-8">
                            <div className="w-8 h-8 border-4 border-secondary border-t-transparent rounded-full animate-spin"></div>
                        </div>
                    ) : availableCoupons.length === 0 ? (
                        <div className="text-center py-8">
                            <div className="inline-block p-4 bg-neutral-100 rounded-full mb-4 text-neutral-400">
                                <TagIcon />
                            </div>
                            <h3 className="text-lg font-bold text-neutral-900 mb-2">Sem cupons ativos</h3>
                            <p className="text-neutral-500 text-sm mb-6 max-w-xs mx-auto">
                                Você precisa criar um cupom de desconto antes de enviá-lo.
                            </p>
                            <button
                                onClick={() => { setIsCouponModalOpen(false); setView('coupons'); }}
                                className="px-6 py-2 bg-secondary text-white font-bold rounded-full hover:bg-secondary-dark shadow-md transition-all hover:-translate-y-0.5"
                            >
                                + Criar Novo Cupom
                            </button>
                        </div>
                    ) : (
                        <div className="space-y-3 max-h-[400px] overflow-y-auto pr-2">
                            <p className="text-sm text-neutral-600 mb-4">Selecione o cupom que deseja oferecer para <strong>{selectedCart?.userName}</strong>:</p>

                            {availableCoupons.map(coupon => (
                                <div
                                    key={coupon.id}
                                    onClick={() => handleSelectCoupon(coupon)}
                                    className="relative overflow-hidden border-2 border-transparent bg-neutral-50 rounded-xl p-4 hover:border-secondary hover:bg-secondary/5 cursor-pointer transition-all group"
                                >
                                    <div className="flex justify-between items-center relative z-10">
                                        <div className="flex items-center gap-4">
                                            <div className="w-14 h-14 rounded-full bg-white shadow-sm flex items-center justify-center text-secondary font-black text-xl border border-neutral-100 group-hover:border-secondary/30">
                                                {coupon.discount_percent}%
                                            </div>
                                            <div>
                                                <p className="font-mono font-black text-lg text-neutral-800 tracking-wide uppercase">{coupon.code}</p>
                                                <p className="text-xs font-medium text-neutral-500">Validade: {new Date(coupon.expiration_date).toLocaleDateString('pt-BR')}</p>
                                            </div>
                                        </div>
                                        <div className="bg-secondary text-white text-xs font-bold px-3 py-1.5 rounded-full opacity-0 group-hover:opacity-100 transition-opacity shadow-sm translate-x-2 group-hover:translate-x-0">
                                            Enviar
                                        </div>
                                    </div>
                                    {/* Decoration */}
                                    <div className="absolute -right-4 -top-4 w-24 h-24 bg-secondary/5 rounded-full blur-xl group-hover:bg-secondary/10 transition-colors"></div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </Modal>

            {/* Modal Lightbox: Visualização Ampliada das Fotos no Carrinho */}
            {viewingCart && viewingCart.items[viewingItemIndex] && (() => {
                const activeItem = viewingCart.items[viewingItemIndex];
                const cartTotal = viewingCart.items.reduce((acc, item) => acc + item.price, 0);
                const hasMultiple = viewingCart.items.length > 1;

                return (
                    <div
                        className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
                        onClick={handleClosePhotoViewer}
                    >
                        <div
                            className="bg-neutral-900 border border-white/10 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden"
                            onClick={(e) => e.stopPropagation()}
                        >
                            {/* Cabeçalho do Modal */}
                            <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 bg-neutral-950/60 gap-3">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <h3 className="text-white font-bold text-sm sm:text-base truncate">
                                            Carrinho de {viewingCart.userName}
                                        </h3>
                                        <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-primary/20 text-primary border border-primary/30">
                                            Foto {viewingItemIndex + 1} de {viewingCart.items.length}
                                        </span>
                                    </div>
                                    <p className="text-xs text-neutral-400 flex items-center gap-1.5 mt-0.5">
                                        <ClockIcon />
                                        <span>Adicionada em {formatCartDateTime(viewingCart.date)}</span>
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={handleClosePhotoViewer}
                                    className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center transition-colors shrink-0 cursor-pointer"
                                    title="Fechar (Esc)"
                                >
                                    <svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                                        <line x1="18" y1="6" x2="6" y2="18"></line>
                                        <line x1="6" y1="6" x2="18" y2="18"></line>
                                    </svg>
                                </button>
                            </div>

                            {/* Palco da Foto Ampliada */}
                            <div className="relative flex-1 bg-black/90 flex items-center justify-center min-h-[280px] sm:min-h-[420px] p-4 overflow-hidden">
                                {hasMultiple && (
                                    <button
                                        type="button"
                                        onClick={() => setViewingItemIndex(prev => (prev - 1 + viewingCart.items.length) % viewingCart.items.length)}
                                        className="absolute left-3 z-10 w-10 h-10 rounded-full bg-black/60 hover:bg-black/85 border border-white/15 text-white flex items-center justify-center transition-all cursor-pointer"
                                        title="Foto anterior (←)"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                            <polyline points="15 18 9 12 15 6"></polyline>
                                        </svg>
                                    </button>
                                )}

                                <img
                                    src={activeItem.preview_url}
                                    alt={activeItem.title || 'Foto no carrinho'}
                                    className="max-h-[58vh] max-w-full object-contain rounded-lg shadow-2xl select-none"
                                />

                                {hasMultiple && (
                                    <button
                                        type="button"
                                        onClick={() => setViewingItemIndex(prev => (prev + 1) % viewingCart.items.length)}
                                        className="absolute right-3 z-10 w-10 h-10 rounded-full bg-black/60 hover:bg-black/85 border border-white/15 text-white flex items-center justify-center transition-all cursor-pointer"
                                        title="Próxima foto (→)"
                                    >
                                        <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                            <polyline points="9 18 15 12 9 6"></polyline>
                                        </svg>
                                    </button>
                                )}
                            </div>

                            {/* Rodapé com Detalhes da Foto + Miniaturas */}
                            <div className="px-5 py-4 bg-neutral-900 border-t border-white/10 space-y-3">
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                    <div className="min-w-0">
                                        <p className="text-white font-semibold text-sm truncate" title={activeItem.title}>
                                            {activeItem.title || 'Foto sem título'}
                                        </p>
                                        <p className="text-xs text-neutral-400 mt-0.5">
                                            Valor desta foto:{' '}
                                            <span className="text-emerald-400 font-bold">
                                                R$ {Number(activeItem.price || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                            </span>
                                            {hasMultiple && (
                                                <span className="ml-2 text-neutral-500">
                                                    • Total no carrinho: R$ {cartTotal.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                                                </span>
                                            )}
                                        </p>
                                    </div>

                                    {viewingCart.userPhone && viewingCart.status !== 'converted' && viewingCart.status !== 'lost' && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                handleWhatsAppContact(viewingCart, 'recover');
                                            }}
                                            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#25D366] hover:bg-[#20bd5a] rounded-lg shadow-sm transition-colors shrink-0 cursor-pointer"
                                        >
                                            <WhatsAppIcon />
                                            Abordar no WhatsApp
                                        </button>
                                    )}
                                </div>

                                {hasMultiple && (
                                    <div className="flex items-center gap-2 overflow-x-auto pt-1 pb-0.5">
                                        {viewingCart.items.map((item, idx) => (
                                            <button
                                                key={item.photo_id || idx}
                                                type="button"
                                                onClick={() => setViewingItemIndex(idx)}
                                                className={`relative flex-shrink-0 w-14 h-14 rounded-lg overflow-hidden transition-all cursor-pointer ${
                                                    idx === viewingItemIndex
                                                        ? 'ring-2 ring-primary scale-105 opacity-100'
                                                        : 'opacity-50 hover:opacity-85'
                                                }`}
                                                title={item.title || `Foto ${idx + 1}`}
                                            >
                                                <img
                                                    src={item.preview_url}
                                                    alt={item.title || `Foto ${idx + 1}`}
                                                    className="w-full h-full object-cover"
                                                />
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                );
            })()}

            {notification && (
                <Toast
                    message={notification.message}
                    type={notification.type}
                    onClose={() => setNotification(null)}
                />
            )}
        </div>
    );
};

export default PhotographerAbandonedCarts;
