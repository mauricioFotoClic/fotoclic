
import React from 'react';
import type { User, Page } from '../../types';
import { useToast } from '../../contexts/ToastContext';
import { useLanguage } from '../../contexts/LanguageContext';
import LanguageSelector from '../LanguageSelector';
import Logo from '../Logo';

type PhotographerView = 'dashboard' | 'events-analytics' | 'photos' | 'sales' | 'payouts' | 'profile' | 'portfolio-preview' | 'coupons' | 'abandoned-carts' | 'discounts' | 'communications' | 'business-card';

interface PhotographerSidebarProps {
    user: User;
    activeView: PhotographerView;
    setView: (view: PhotographerView) => void;
    onLogout: () => void;
    onNavigate?: (page: Page) => void;
    isOpen: boolean;
    onClose: () => void;
    abandonedCartsCount?: number;
}

const NavLink: React.FC<{
    label: string;
    isActive: boolean;
    onClick: () => void;
    icon: React.ReactNode;
    badge?: string;
}> = ({ label, isActive, onClick, icon, badge }) => {
    return (
        <button
            onClick={onClick}
            className={`group relative flex items-center w-full px-3 py-3 mb-1 text-[13px] font-medium rounded-lg transition-all duration-200 whitespace-nowrap ${isActive
                ? 'bg-primary/10 text-primary'
                : 'text-neutral-500 hover:bg-neutral-50 hover:text-neutral-900'
                }`}
        >
            {isActive && (
                <div className="absolute left-0 top-1/2 -translate-y-1/2 h-6 w-1 bg-primary rounded-r-md"></div>
            )}

            <div className="relative flex-shrink-0 mr-2">
                <span className={`flex transition-colors duration-200 ${isActive ? 'text-primary' : 'text-neutral-400 group-hover:text-neutral-600'}`}>
                    {icon}
                </span>
                {badge && (
                    <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[10px] font-bold text-white shadow ring-2 ring-white">
                        {badge}
                    </span>
                )}
            </div>

            <span className="truncate">{label}</span>
        </button>
    );
};

const SectionLabel: React.FC<{ label: string }> = ({ label }) => (
    <p className="px-4 mt-6 mb-2 text-xs font-bold text-neutral-400 uppercase tracking-widest font-display">
        {label}
    </p>
);

// Icons
const HomeIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>;
const ImageIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>;
const DollarSignIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="1" x2="12" y2="23"></line><path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6"></path></svg>;
const ChartIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="20" x2="18" y2="10"></line><line x1="12" y1="20" x2="12" y2="4"></line><line x1="6" y1="20" x2="6" y2="14"></line></svg>;
const UserIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>;
const EyeIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"></path><circle cx="12" cy="12" r="3"></circle></svg>;
const TicketIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2-2H5a2 2 0 0 1-2-2V5z"></path><path d="M3 12h18"></path><path d="M12 3v18"></path></svg>;
const LogOutIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>;
const CartIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="21" r="1"></circle><circle cx="20" cy="21" r="1"></circle><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"></path></svg>;
const PercentIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="5" x2="5" y2="19"></line><circle cx="6.5" cy="6.5" r="2.5"></circle><circle cx="17.5" cy="17.5" r="2.5"></circle></svg>;
const QrCodeIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><rect x="7" y="7" width="3" height="3"></rect><rect x="14" y="7" width="3" height="3"></rect><rect x="7" y="14" width="3" height="3"></rect><rect x="14" y="14" width="3" height="3"></rect></svg>;
import { X, Building2, ArrowRight } from 'lucide-react';

const PhotographerSidebar: React.FC<PhotographerSidebarProps> = ({ user, activeView, setView, onLogout, onNavigate, isOpen, onClose, abandonedCartsCount }) => {
    const { t } = useLanguage();

    return (
        <>
            {/* Mobile Overlay - Only visible when open on mobile */}
            <div
                className={`fixed inset-0 bg-black/50 z-40 md:hidden transition-opacity duration-300 backdrop-blur-sm ${isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
                    }`}
                onClick={onClose}
            ></div>

            {/* Sidebar Container */}
            <aside
                className={`
                    fixed md:sticky top-0 md:top-24 left-0 z-50 h-full md:h-[calc(100vh-128px)] w-72 md:w-64 
                    bg-white text-neutral-800 
                    shadow-2xl md:shadow-lg border-r md:border border-neutral-100 md:rounded-2xl
                    transform transition-transform duration-300 ease-in-out
                    flex flex-col
                    ${isOpen ? 'translate-x-0' : '-translate-x-full md:translate-x-0'}
                `}
            >
                {/* Mobile Header with Close Button */}
                <div className="md:hidden flex items-center justify-between p-4 border-b border-neutral-100">
                    <Logo size={20} useImage={true} />
                    <button
                        onClick={onClose}
                        className="p-2 text-neutral-500 hover:bg-neutral-100 rounded-full transition-colors"
                    >
                        <X size={20} />
                    </button>
                </div>

                <div className="flex-1 overflow-y-auto custom-scrollbar">
                    {/* Profile Section */}
                    <div className="flex flex-col items-center py-6 border-b border-neutral-100">
                        <div className="relative mb-3">
                            <div className="relative p-1 bg-white rounded-full border border-neutral-100 shadow-sm">
                                <img
                                    src={user.avatar_url}
                                    alt={user.name}
                                    className="w-16 h-16 rounded-full object-cover"
                                />
                            </div>
                            <div className={`absolute bottom-1 right-1 w-3.5 h-3.5 rounded-full border-2 border-white ${user.is_active ? 'bg-green-500' : 'bg-red-500'}`}></div>
                        </div>

                        <h3 className="text-sm font-display font-bold text-neutral-900 text-center px-4">
                            {user.name}
                        </h3>

                        <div className="mt-2 flex items-center gap-2">
                            <LanguageSelector variant="inline" />
                        </div>
                    </div>

                    {/* Navigation */}
                    <nav className="px-2 pb-4">
                        <SectionLabel label="Principal" />
                        <NavLink label={t('photographer.sidebar_dashboard')} isActive={activeView === 'dashboard'} onClick={() => { setView('dashboard'); onClose(); }} icon={<HomeIcon />} />
                        <NavLink label="Desempenho" isActive={activeView === 'events-analytics'} onClick={() => { setView('events-analytics'); onClose(); }} icon={<ChartIcon />} />
                        <NavLink label={t('photographer.sidebar_discounts')} isActive={activeView === 'discounts'} onClick={() => { setView('discounts'); onClose(); }} icon={<PercentIcon />} />
                        <NavLink label={t('photographer.my_events')} isActive={activeView === 'photos'} onClick={() => { setView('photos'); onClose(); }} icon={<ImageIcon />} />
                        <NavLink label="Ver Meu Portfólio" isActive={activeView === 'portfolio-preview'} onClick={() => { setView('portfolio-preview'); onClose(); }} icon={<EyeIcon />} />

                        <SectionLabel label="Financeiro" />
                        <NavLink label={t('photographer.sidebar_sales')} isActive={activeView === 'sales'} onClick={() => { setView('sales'); onClose(); }} icon={<DollarSignIcon />} />
                        <NavLink
                            label={t('photographer.sidebar_abandoned_carts')}
                            isActive={activeView === 'abandoned-carts'}
                            onClick={() => { setView('abandoned-carts'); onClose(); }}
                            icon={<CartIcon />}
                            badge={abandonedCartsCount && abandonedCartsCount > 0 ? abandonedCartsCount.toString() : undefined}
                        />
                        <NavLink label={t('photographer.sidebar_payouts')} isActive={activeView === 'payouts'} onClick={() => { setView('payouts'); onClose(); }} icon={<ChartIcon />} />

                        <SectionLabel label="Marketing" />
                        <NavLink label={t('photographer.sidebar_coupons')} isActive={activeView === 'coupons'} onClick={() => { setView('coupons'); onClose(); }} icon={<TicketIcon />} />
                        <NavLink label={t('photographer.sidebar_business_card')} isActive={activeView === 'business-card'} onClick={() => { setView('business-card'); onClose(); }} icon={<QrCodeIcon />} />
                        <NavLink label={t('photographer.sidebar_communications')} isActive={activeView === 'communications'} onClick={() => { setView('communications'); onClose(); }} icon={<UserIcon />} />

                        <SectionLabel label="Conta" />
                        <NavLink label={t('photographer.sidebar_profile')} isActive={activeView === 'profile'} onClick={() => { setView('profile'); onClose(); }} icon={<UserIcon />} />

                        {/* Producer Mode Switcher Banner */}
                        {onNavigate && (
                            <div className="mt-6 mb-2 p-3 bg-gradient-to-br from-amber-50 to-amber-100/60 border border-amber-200/80 rounded-xl shadow-xs">
                                <div className="flex items-center gap-2 mb-1.5">
                                    <span className="p-1.5 bg-amber-500 text-white rounded-lg shadow-xs flex-shrink-0">
                                        <Building2 size={16} />
                                    </span>
                                    <div>
                                        <div className="flex items-center gap-1.5 flex-wrap">
                                            <span className="text-xs font-bold text-neutral-900">Modo Produtor</span>
                                            <span className="text-[9px] uppercase tracking-wider font-extrabold bg-amber-500 text-white px-1.5 py-0.5 rounded-full">Incluso</span>
                                        </div>
                                    </div>
                                </div>
                                <p className="text-[11px] text-neutral-600 leading-tight mb-2.5">
                                    Você também é Produtor! Crie eventos e monte equipes com até <strong>100 fotógrafos</strong>.
                                </p>
                                <button
                                    onClick={() => {
                                        onClose();
                                        onNavigate({ name: 'producer' });
                                    }}
                                    className="w-full flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-bold text-amber-900 bg-amber-200 hover:bg-amber-300 active:scale-[0.98] rounded-lg transition-all shadow-xs cursor-pointer"
                                >
                                    <span>Painel do Produtor</span>
                                    <ArrowRight size={13} />
                                </button>
                            </div>
                        )}
                    </nav>
                </div>

                {/* Logout */}
                <div className="p-4 border-t border-neutral-100 bg-white md:rounded-b-2xl">
                    <button
                        onClick={onLogout}
                        className="flex items-center w-full px-4 py-3 text-sm font-medium text-neutral-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-all duration-200"
                    >
                        <span className="mr-3"><LogOutIcon /></span>
                        <span>{t('nav.logout')}</span>
                    </button>
                </div>
            </aside>
        </>
    );
};

export default PhotographerSidebar;


