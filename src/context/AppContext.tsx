import React, { createContext, useContext, useState, useEffect, useCallback, useMemo } from 'react';
import { formatPrice as formatPriceUtil } from '../utils/currency';
import {
  Product,
  Category,
  BuyingGuide,
  Comparison,
  Review,
  Article,
  ProblemCollection,
  BudgetTier,
  Merchant,
  Author,
  TeamPermissions
} from '../types';
import { api, isApiUnavailable, setApiAuthToken } from '../services/api';
import {
  firebaseAdminLogin,
  firebaseAdminGoogleLogin,
  firebaseAdminLogout,
  resolveFirebaseAdminProfile
} from '../services/adminAuth';
import {
  DEFAULT_PERMISSIONS_BY_ROLE,
  normalizePermissions
} from '../services/firebaseSync';
import { isArticleExcluded, sortArticlesNewestFirst } from '../utils/articleVisibility';
import { db, auth } from '../firebase/config';
import { onAuthStateChanged } from 'firebase/auth';
import { collection, getDocs } from 'firebase/firestore';

// Initial fallback datasets for zero-latency initial paint
import { products as initialProducts } from '../data/products';
import { categories as initialCategories } from '../data/categories';
import { buyingGuides as initialGuides } from '../data/buyingGuides';
import { comparisons as initialComparisons } from '../data/comparisons';
import { reviews as initialReviews } from '../data/reviews';
import { articles as initialArticles } from '../data/articles';
import { problemCollections as initialProblems } from '../data/problemCollections';
import { budgetTiers as initialBudgets } from '../data/budgetTiers';
import { merchants as initialMerchants } from '../data/merchants';
import { authors as initialAuthors } from '../data/authors';

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: 'OWNER' | 'ADMIN' | 'EDITOR';
  status: 'active' | 'disabled';
  permissions?: TeamPermissions;
  lastLogin?: string;
}

import {
  COUNTRIES,
  REGIONS_CONFIG,
  type RegionConfig,
  type CountryCode,
  type RegionBudgetTier,
  type RegionTrustBadge
} from '../config/regions';

export {
  COUNTRIES,
  REGIONS_CONFIG,
  type RegionConfig,
  type CountryCode,
  type RegionBudgetTier,
  type RegionTrustBadge
};

interface AppContextType {
  // Navigation & Router
  currentPath: string;
  navigate: (path: string, options?: { replace?: boolean; scroll?: boolean }) => void;

  // Market / Country Selector
  selectedCountry: 'IN' | 'US' | 'UK' | 'CA';
  setSelectedCountry: (country: 'IN' | 'US' | 'UK' | 'CA') => void;
  currentRegion: RegionConfig;

  // Search Modal
  searchModalOpen: boolean;
  setSearchModalOpen: (open: boolean) => void;

  // AI Buying Advisor Modal
  aiAdvisorOpen: boolean;
  setAiAdvisorOpen: (open: boolean) => void;
  initialAiPrompt: string;
  openAiAdvisorWithPrompt: (prompt?: string) => void;

  // Saved Wishlist
  savedProductIds: string[];
  toggleSaveProduct: (productId: string) => void;
  isProductSaved: (productId: string) => boolean;

  // Compare Tray
  compareProductIds: string[];
  addToCompare: (productId: string) => void;
  removeFromCompare: (productId: string) => void;
  clearCompare: () => void;
  isProductInCompare: (productId: string) => boolean;

  // Affiliate Modal & Tracking
  affiliateRedirect: {
    isOpen: boolean;
    productName: string;
    merchantName: string;
    url: string;
  } | null;
  triggerAffiliateClick: (product: Product, sourcePage?: string, ctaType?: string) => void;
  closeAffiliateModal: () => void;

  // Live Database Content
  products: Product[];
  categories: Category[];
  buyingGuides: BuyingGuide[];
  comparisons: Comparison[];
  reviews: Review[];
  articles: Article[];
  problemCollections: ProblemCollection[];
  budgetTiers: BudgetTier[];
  merchants: Merchant[];
  authors: Author[];
  settings: Record<string, any>;
  isLoadingData: boolean;
  isAuthChecking: boolean;
  refreshPublicData: () => Promise<void>;
  updateLogoState: (logoUrl: string) => void;

  // Content Lookups
  getProductBySlug: (slug: string) => Product | undefined;
  getCategoryBySlug: (slug: string) => Category | undefined;
  getGuideBySlug: (slug: string) => BuyingGuide | undefined;
  getComparisonBySlug: (slug: string) => Comparison | undefined;
  getReviewBySlug: (slug: string) => Review | undefined;
  getArticleBySlug: (slug: string) => Article | undefined;
  getProblemBySlug: (slug: string) => ProblemCollection | undefined;
  getBudgetTierByAmount: (amount: number) => BudgetTier | undefined;
  getBudgetTierBySlug: (slug: string) => BudgetTier | undefined;
  getAuthorById: (id: string) => Author | undefined;

  // Currency & Localization
  formatPrice: (price?: number | null) => string;
  getAffiliateUrl: (product: Product) => string;

  // Admin Auth & RBAC
  adminUser: AdminUser | null;
  adminToken: string | null;
  isAdminAuthenticated: boolean;
  isFirebaseCloudConnected: boolean;
  firebaseCloudEmail: string | null;
  loginAdmin: (credentials: { email: string; password: string }) => Promise<void>;
  loginAdminWithGoogle: () => Promise<void>;
  connectFirebaseCloud: () => Promise<void>;
  logoutAdmin: () => Promise<void>;
  hasRole: (allowedRoles: Array<'OWNER' | 'ADMIN' | 'EDITOR'>) => boolean;
  hasPermission: (permission: keyof TeamPermissions) => boolean;
}

const AppContext = createContext<AppContextType | null>(null);

const isCrawlerUserAgent = (): boolean =>
  typeof navigator !== 'undefined' &&
  /googlebot|bingbot|slurp|duckduckbot|baiduspider|yandexbot|oai-searchbot|gptbot|perplexitybot|claudebot|applebot/i.test(
    navigator.userAgent
  );

const ADMIN_SESSION_HINT_KEY = 'nidpik_admin_hint';

const hasAdminSessionHint = (): boolean => {
  if (typeof window === 'undefined') return false;
  if (window.location.pathname.startsWith('/admin')) return true;
  try {
    return localStorage.getItem(ADMIN_SESSION_HINT_KEY) === '1';
  } catch {
    return false;
  }
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [currentPath, setCurrentPath] = useState<string>(() => {
    return window.location.pathname || '/';
  });

  const [searchModalOpen, setSearchModalOpen] = useState(false);

  const [selectedCountry, setSelectedCountry] = useState<'IN' | 'US' | 'UK' | 'CA'>(() => {
    try {
      const stored = localStorage.getItem('nidpik_selected_country');
      if (stored === 'IN' || stored === 'US' || stored === 'UK' || stored === 'CA') {
        return stored;
      }
    } catch {}
    return 'IN';
  });

  const currentRegion = useMemo(() => {
    return REGIONS_CONFIG[selectedCountry] || REGIONS_CONFIG.IN;
  }, [selectedCountry]);



// ... (in AppProvider)

  const formatPrice = (price?: number | null) => {
    return formatPriceUtil(price, selectedCountry);
  };



  const getAffiliateUrl = (product: Product): string => {
    if (!product) return '';
    // If India region and product has dedicated meeshoUrl, prioritize or offer option
    if (selectedCountry === 'IN' && product.meeshoUrl && product.meeshoUrl.trim().length > 0) {
      return product.meeshoUrl.trim();
    }
    if (product.affiliateUrls && product.affiliateUrls.MEESHO && selectedCountry === 'IN') {
      return product.affiliateUrls.MEESHO.trim();
    }
    // 1. Check country-specific URL in affiliateUrls map
    if (product.affiliateUrls && product.affiliateUrls[selectedCountry]) {
      const url = product.affiliateUrls[selectedCountry];
      if (url && url.trim().length > 0) return url.trim();
    }
    // 2. Fallback to any configured URL in affiliateUrls map
    if (product.affiliateUrls) {
      const firstAvailable = Object.values(product.affiliateUrls).find((u) => u && u.trim().length > 0);
      if (firstAvailable) return firstAvailable.trim();
    }
    // 3. Fallback to legacy affiliateUrl
    if (product.affiliateUrl && product.affiliateUrl.trim().length > 0) {
      return product.affiliateUrl.trim();
    }
    return '';
  };




  useEffect(() => {
    try {
      localStorage.setItem('nidpik_selected_country', selectedCountry);
    } catch {}
  }, [selectedCountry]);
  const [aiAdvisorOpen, setAiAdvisorOpen] = useState(false);
  const [initialAiPrompt, setInitialAiPrompt] = useState('');

  const openAiAdvisorWithPrompt = useCallback((prompt?: string) => {
    if (prompt) {
      setInitialAiPrompt(prompt);
    }
    setAiAdvisorOpen(true);
  }, []);
  const [savedProductIds, setSavedProductIds] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem('nidpik_saved_products');
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  const [compareProductIds, setCompareProductIds] = useState<string[]>([]);
  const [affiliateRedirect, setAffiliateRedirect] = useState<{
    isOpen: boolean;
    productName: string;
    merchantName: string;
    url: string;
  } | null>(null);

  // Live Database Content States (with initial seed fallbacks)
  const [products, setProducts] = useState<Product[]>(initialProducts);
  const [categories, setCategories] = useState<Category[]>(initialCategories);
  const [buyingGuides, setBuyingGuides] = useState<BuyingGuide[]>(initialGuides);
  const [comparisons, setComparisons] = useState<Comparison[]>(initialComparisons);
  const [reviews, setReviews] = useState<Review[]>(initialReviews);
  const [articles, setArticles] = useState<Article[]>(() => sortArticlesNewestFirst(initialArticles));
  const [problemCollections, setProblemCollections] = useState<ProblemCollection[]>(initialProblems);
  const [budgetTiers, setBudgetTiers] = useState<BudgetTier[]>(initialBudgets);
  const [merchants, setMerchants] = useState<Merchant[]>(initialMerchants);
  const [authors, setAuthors] = useState<Author[]>(initialAuthors);
  const [settings, setSettings] = useState<Record<string, any>>({});
  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(true);

  // Admin Authentication State (In-memory only; never stored in Web Storage)
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminUser, setAdminUser] = useState<AdminUser | null>(null);
  const [isFirebaseCloudConnected, setIsFirebaseCloudConnected] = useState<boolean>(false);
  const [firebaseCloudEmail, setFirebaseCloudEmail] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.removeItem('nidpik_admin_token');
      localStorage.removeItem('nidpik_admin_user');
      sessionStorage.removeItem('nidpik_admin_token');
      sessionStorage.removeItem('nidpik_admin_user');
    } catch {}
  }, []);

  // Fetch live bootstrap data from backend database & Cloud Firestore
  const refreshPublicData = useCallback(async () => {
    setIsLoadingData(true);
    try {
      const data = await api.public.getBootstrap().catch(() => null);
      if (data) {
        if (data.products?.length) setProducts(data.products);
        if (data.categories?.length) setCategories(data.categories);
        if (data.buyingGuides?.length) setBuyingGuides(data.buyingGuides);
        if (data.comparisons?.length) setComparisons(data.comparisons);
        if (data.reviews?.length) setReviews(data.reviews);
        if (Array.isArray(data.articles)) setArticles(sortArticlesNewestFirst(data.articles));
        if (data.problemCollections?.length) setProblemCollections(data.problemCollections);
        if (data.budgetTiers?.length) setBudgetTiers(data.budgetTiers);
        if (data.merchants?.length) setMerchants(data.merchants);
        if (Array.isArray(data.authors)) setAuthors(data.authors);
        if (data.settings) setSettings(data.settings);
      }

      // Synchronize with Cloud Firestore live collections
      // When a search crawler already received fresh live articles from /api/public/bootstrap,
      // skip client-side Firestore SDK polling so Googlebot avoids hanging WebChannel Listen/channel streams.
      const skipBotFirestoreSync = isCrawlerUserAgent() && Boolean(data && Array.isArray(data.articles));
      if (!skipBotFirestoreSync) {
        try {
          // 1. Live Firestore Products
          const prodSnap = await getDocs(collection(db, 'products'));
        if (!prodSnap.empty) {
          const cloudProds: Product[] = [];
          prodSnap.forEach((d) => {
            cloudProds.push({ id: d.id, ...d.data() } as Product);
          });
          setProducts((prev) => {
            const map = new Map<string, Product>();
            prev.forEach((p) => map.set(p.id, p));
            cloudProds.forEach((p) => map.set(p.id, p));
            return Array.from(map.values());
          });
        }

        // 2. Live Firestore Articles + Express Admin Store (respects DELETED markers and keeps newest posts first)
        const adminArtList = adminToken ? await api.articles.getAll().catch(() => null) : null;
        const artSnap = await getDocs(collection(db, 'articles'));
        const cloudArticles: Article[] = [];
        const deletedArticleIds = new Set<string>();
        artSnap.forEach((d) => {
          const item = { id: d.id, ...d.data() } as Article;
          if (isArticleExcluded(item)) {
            deletedArticleIds.add(item.id);
          } else {
            cloudArticles.push(item);
          }
        });

        if (!artSnap.empty || Array.isArray(adminArtList) || Array.isArray(data?.articles)) {
          setArticles((prev) => {
            const baseList = Array.isArray(adminArtList)
              ? adminArtList
              : (Array.isArray(data?.articles) ? data.articles : prev);
            const map = new Map<string, Article>();
            baseList.forEach((a: Article) => {
              if (!isArticleExcluded(a) && !deletedArticleIds.has(a.id)) {
                map.set(a.id, a);
              }
            });
            cloudArticles.forEach((a) => {
              if (!isArticleExcluded(a) && !deletedArticleIds.has(a.id)) {
                map.set(a.id, a);
              }
            });
            return sortArticlesNewestFirst(Array.from(map.values()));
          });
        }

        // 3. Live Firestore Categories
        const catSnap = await getDocs(collection(db, 'categories'));
        if (!catSnap.empty) {
          const cloudCats: Category[] = [];
          catSnap.forEach((d) => {
            cloudCats.push({ id: d.id, ...d.data() } as Category);
          });
          setCategories((prev) => {
            const map = new Map<string, Category>();
            prev.forEach((c) => map.set(c.id, c));
            cloudCats.forEach((c) => map.set(c.id, c));
            return Array.from(map.values());
          });
        }

        // 4. Live Firestore Buying Guides
        const guideSnap = await getDocs(collection(db, 'buying_guides'));
        if (!guideSnap.empty) {
          const cloudGuides: BuyingGuide[] = [];
          guideSnap.forEach((d) => {
            cloudGuides.push({ id: d.id, ...d.data() } as BuyingGuide);
          });
          setBuyingGuides((prev) => {
            const map = new Map<string, BuyingGuide>();
            prev.forEach((g) => map.set(g.id, g));
            cloudGuides.forEach((g) => map.set(g.id, g));
            return Array.from(map.values());
          });
        }

        // 5. Live Firestore Authors (respecting DELETED tombstones so removed defaults stay deleted)
        const authSnap = await getDocs(collection(db, 'authors'));
        if (!authSnap.empty) {
          const cloudAuthors: Author[] = [];
          const deletedAuthorIds = new Set<string>();
          authSnap.forEach((d) => {
            const item = { id: d.id, ...d.data() } as Author;
            if (item.status === 'DELETED') {
              deletedAuthorIds.add(item.id);
            } else {
              cloudAuthors.push(item);
            }
          });
          setAuthors((prev) => {
            const baseList = Array.isArray(data?.authors) ? data.authors : prev;
            const map = new Map<string, Author>();
            baseList.forEach((a: Author) => {
              if (!deletedAuthorIds.has(a.id) && a.status !== 'DELETED') {
                map.set(a.id, a);
              }
            });
            cloudAuthors.forEach((a) => {
              if (!deletedAuthorIds.has(a.id)) {
                map.set(a.id, a);
              }
            });
            return Array.from(map.values());
          });
        }
        } catch (fErr) {
          console.warn('[NIDPIK] Firestore real-time sync note:', fErr);
        }
      }
    } catch (err) {
      console.warn('[NIDPIK] Backend bootstrap loaded fallback:', err);
    } finally {
      setIsLoadingData(false);
    }
  }, [adminToken]);

  useEffect(() => {
    refreshPublicData();
  }, [refreshPublicData]);

  // Restore active Admin Session on Mount (only on /admin* or when an admin session hint exists; skips public guests & crawlers)
  useEffect(() => {
    let cancelled = false;

    const clearSession = () => {
      if (cancelled) return;
      setApiAuthToken(null);
      setAdminToken(null);
      setAdminUser(null);
      try {
        localStorage.removeItem(ADMIN_SESSION_HINT_KEY);
      } catch {}
    };

    if (isCrawlerUserAgent() || !hasAdminSessionHint()) {
      setApiAuthToken(null);
      setAdminToken(null);
      setAdminUser(null);
      setIsAuthChecking(false);
      return;
    }

    const restoreSession = async () => {
      try {
        const res = await api.auth.me();
        if (!cancelled && res.user) {
          const role = res.user.role === 'OWNER' || res.user.role === 'ADMIN' ? res.user.role : 'EDITOR';
          const safeUser: AdminUser = {
            ...res.user,
            email: res.user.email || 'admin@nidpik.com',
            name: res.user.name || 'NIDPIK Site Administrator',
            role,
            permissions: normalizePermissions(role, res.user.permissions)
          };
          setIsLoadingData(true);
          setAdminToken('cookie-session');
          setAdminUser(safeUser);
          try {
            localStorage.setItem(ADMIN_SESSION_HINT_KEY, '1');
          } catch {}
          return;
        }
      } catch (err) {
        if (!isApiUnavailable(err)) {
          // Check Firebase Auth state even when Express returns 401 (e.g., signed in via Google)
          try {
            await auth.authStateReady();
            if (!cancelled && auth.currentUser) {
              const fbToken = await auth.currentUser.getIdToken();
              const profile = await resolveFirebaseAdminProfile(auth.currentUser);
              setApiAuthToken(fbToken);
              setIsLoadingData(true);
              setAdminToken(fbToken);
              setAdminUser(profile);
              try {
                localStorage.setItem(ADMIN_SESSION_HINT_KEY, '1');
              } catch {}
              return;
            }
          } catch {}
          clearSession();
          return;
        }
      }

      try {
        await auth.authStateReady();
        if (!cancelled && auth.currentUser) {
          const fbToken = await auth.currentUser.getIdToken();
          const profile = await resolveFirebaseAdminProfile(auth.currentUser);
          setApiAuthToken(fbToken);
          setIsLoadingData(true);
          setAdminToken(fbToken);
          setAdminUser(profile);
          try {
            localStorage.setItem(ADMIN_SESSION_HINT_KEY, '1');
          } catch {}
        } else {
          clearSession();
        }
      } catch {
        clearSession();
      }
    };

    restoreSession().finally(() => {
      if (!cancelled) {
        setIsAuthChecking(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Track live Firebase Auth connection for Firestore writes
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (fbUser) => {
      setIsFirebaseCloudConnected(Boolean(fbUser && fbUser.emailVerified));
      setFirebaseCloudEmail(fbUser?.email || null);
    });
    return () => unsubscribe();
  }, []);

  // Sync route with browser history
  useEffect(() => {
    const handlePopState = () => {
      setCurrentPath(window.location.pathname);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Save wishlist to localStorage
  useEffect(() => {
    try {
      localStorage.setItem('nidpik_saved_products', JSON.stringify(savedProductIds));
    } catch (e) {
      console.warn('Could not save to localStorage', e);
    }
  }, [savedProductIds]);

  // Global keyboard shortcut: Cmd+K / Ctrl+K opens search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchModalOpen(prev => !prev);
      }
      if (e.key === 'Escape') {
        setSearchModalOpen(false);
        setAffiliateRedirect(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const navigate = (path: string, options: { replace?: boolean; scroll?: boolean } = { scroll: true }) => {
    if (options.replace) {
      window.history.replaceState({}, '', path);
    } else {
      window.history.pushState({}, '', path);
    }
    setCurrentPath(path);
    if (options.scroll !== false) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const toggleSaveProduct = (productId: string) => {
    setSavedProductIds(prev =>
      prev.includes(productId) ? prev.filter(id => id !== productId) : [...prev, productId]
    );
  };

  const isProductSaved = (productId: string) => savedProductIds.includes(productId);

  const addToCompare = (productId: string) => {
    setCompareProductIds(prev => {
      if (prev.includes(productId)) return prev;
      if (prev.length >= 3) {
        return [...prev.slice(1), productId];
      }
      return [...prev, productId];
    });
  };

  const removeFromCompare = (productId: string) => {
    setCompareProductIds(prev => prev.filter(id => id !== productId));
  };

  const clearCompare = () => setCompareProductIds([]);

  const isProductInCompare = (productId: string) => compareProductIds.includes(productId);

  const triggerAffiliateClick = (product: Product, sourcePage?: string, ctaType?: string) => {
    // 1. Record analytics click beacon to backend
    api.analytics.trackClick({
      productId: product.id,
      merchantId: product.merchant.id,
      sourcePage: sourcePage || currentPath,
      ctaType: ctaType || 'check_price'
    });

    // 2. Open affiliate modal
    setAffiliateRedirect({
      isOpen: true,
      productName: product.name,
      merchantName: product.merchant.name,
      url: getAffiliateUrl(product)
    });
  };

  const closeAffiliateModal = () => {
    setAffiliateRedirect(null);
  };

  // Content Lookups
  const getProductBySlug = useCallback((slug: string) => {
    return products.find(p => p.slug === slug || p.id === slug);
  }, [products]);

  const getCategoryBySlug = useCallback((slug: string) => {
    return categories.find(c => c.slug === slug || c.id === slug);
  }, [categories]);

  const getGuideBySlug = useCallback((slug: string) => {
    return buyingGuides.find(g => g.slug === slug || g.id === slug);
  }, [buyingGuides]);

  const getComparisonBySlug = useCallback((slug: string) => {
    return comparisons.find(c => c.slug === slug || c.id === slug);
  }, [comparisons]);

  const getReviewBySlug = useCallback((slug: string) => {
    return reviews.find(r => r.slug === slug || r.id === slug || r.productId === slug);
  }, [reviews]);

  const getArticleBySlug = useCallback((slug: string) => {
    return articles.find(a => a.slug === slug || a.id === slug);
  }, [articles]);

  const getProblemBySlug = useCallback((slug: string) => {
    return problemCollections.find(p => p.slug === slug || p.id === slug);
  }, [problemCollections]);

  const getBudgetTierByAmount = useCallback((amount: number) => {
    return budgetTiers.find(b => b.amount === amount);
  }, [budgetTiers]);

  const getBudgetTierBySlug = useCallback((slug: string) => {
    return budgetTiers.find(b => b.slug === slug);
  }, [budgetTiers]);

  const getAuthorById = useCallback((id: string) => {
    return authors.find(a => a.id === id);
  }, [authors]);

  // Admin Auth Handlers (in-memory token + HttpOnly cookie)
  const applyAdminSession = (token: string, user: AdminUser) => {
    const role = user.role === 'OWNER' || user.role === 'ADMIN' ? user.role : 'EDITOR';
    const safeUser: AdminUser = {
      ...user,
      email: user.email || 'admin@nidpik.com',
      name: user.name || 'NIDPIK Site Administrator',
      role,
      permissions: normalizePermissions(role, user.permissions)
    };
    setApiAuthToken(token);
    setAdminToken(token);
    setAdminUser(safeUser);
    try {
      localStorage.setItem(ADMIN_SESSION_HINT_KEY, '1');
    } catch {}
  };

  const loginAdmin = async (credentials: { email: string; password: string }) => {
    // 1) Express backend session (dev / AI Studio / Cloud Run).
    try {
      const res = await api.auth.login(credentials);
      if (res && typeof res.token === 'string' && res.token && res.user) {
        applyAdminSession(res.token, res.user);
        // Also attempt Firebase Auth sign-in silently if password auth exists
        await firebaseAdminLogin(credentials.email, credentials.password).catch(() => null);
        return;
      }
      const malformed = new Error('Malformed login response from backend') as Error & {
        code: string;
      };
      malformed.code = 'API_UNAVAILABLE';
      throw malformed;
    } catch (err) {
      if (!isApiUnavailable(err)) {
        throw err;
      }
    }

    // 2) Firebase Authentication fallback (static Firebase Hosting).
    const { token, user } = await firebaseAdminLogin(credentials.email, credentials.password);
    applyAdminSession(token, user as AdminUser);
  };

  const loginAdminWithGoogle = async () => {
    const { token, user } = await firebaseAdminGoogleLogin();
    applyAdminSession(token, user as AdminUser);
  };

  const connectFirebaseCloud = async () => {
    const { token, user } = await firebaseAdminGoogleLogin();
    // Preserve active Express cookie/session token if already authenticated on Express;
    // otherwise establish the Firebase Admin session cleanly.
    if (!adminToken || !adminUser) {
      applyAdminSession(token, user as AdminUser);
    }
  };

  const logoutAdmin = async () => {
    await firebaseAdminLogout().catch(() => {});
    try {
      await api.auth.logout();
    } catch {
      // Continue client cleanup even if network fails
    }
    setApiAuthToken(null);
    setAdminToken(null);
    setAdminUser(null);
    try {
      localStorage.removeItem(ADMIN_SESSION_HINT_KEY);
    } catch {}
    navigate('/admin/login');
  };

  const hasRole = useCallback((allowedRoles: Array<'OWNER' | 'ADMIN' | 'EDITOR'>) => {
    if (!adminUser) return false;
    return allowedRoles.includes(adminUser.role);
  }, [adminUser]);

  const hasPermission = useCallback((permission: keyof TeamPermissions) => {
    if (!adminUser) return false;
    if (adminUser.role === 'OWNER') return true;
    const perms = adminUser.permissions || DEFAULT_PERMISSIONS_BY_ROLE[adminUser.role];
    return Boolean(perms && perms[permission]);
  }, [adminUser]);

  const updateLogoState = useCallback((newLogoUrl: string) => {
    setSettings(prev => ({
      ...prev,
      general: {
        ...(prev.general || {}),
        logoUrl: newLogoUrl
      }
    }));
  }, []);

  return (
    <AppContext.Provider
      value={{
        currentPath,
        navigate,
        selectedCountry,
        setSelectedCountry,
        currentRegion,
        searchModalOpen,
        setSearchModalOpen,
        aiAdvisorOpen,
        setAiAdvisorOpen,
        initialAiPrompt,
        openAiAdvisorWithPrompt,
        savedProductIds,
        toggleSaveProduct,
        isProductSaved,
        compareProductIds,
        addToCompare,
        removeFromCompare,
        clearCompare,
        isProductInCompare,
        affiliateRedirect,
        triggerAffiliateClick,
        closeAffiliateModal,

        // Live Database Content
        products,
        categories,
        buyingGuides,
        comparisons,
        reviews,
        articles,
        problemCollections,
        budgetTiers,
        merchants,
        authors,
        settings,
        isLoadingData,
        isAuthChecking,
        refreshPublicData,
        updateLogoState,

        // Lookups
        getProductBySlug,
        getCategoryBySlug,
        getGuideBySlug,
        getComparisonBySlug,
        getReviewBySlug,
        getArticleBySlug,
        getProblemBySlug,
        getBudgetTierByAmount,
        getBudgetTierBySlug,
        getAuthorById,

        // Currency & Localization
        formatPrice,
        getAffiliateUrl,

        // Admin Auth & RBAC
        adminUser,
        adminToken,
        isAdminAuthenticated: Boolean(adminToken && adminUser),
        isFirebaseCloudConnected,
        firebaseCloudEmail,
        loginAdmin,
        loginAdminWithGoogle,
        connectFirebaseCloud,
        logoutAdmin,
        hasRole,
        hasPermission
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
