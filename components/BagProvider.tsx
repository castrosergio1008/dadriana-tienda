'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

import {
  addItemToBag,
  bagItemCount,
  bagSubtotalCents,
  buildBagWhatsappMessage,
  readBagFromStorage,
  removeBagItem,
  updateBagItemQty,
  writeBagToStorage,
  type BagItem,
  type BagItemInput,
} from '@/lib/bag';

type BagContextValue = {
  items: BagItem[];
  itemCount: number;
  subtotalCents: number | null;
  whatsappNumber: string | null;
  isOpen: boolean;
  openBag: () => void;
  closeBag: () => void;
  toggleBag: () => void;
  addItem: (input: BagItemInput) => void;
  removeItem: (slug: string) => void;
  updateQty: (slug: string, quantity: number) => void;
  clearBag: () => void;
  checkoutHref: string | null;
};

const BagContext = createContext<BagContextValue | null>(null);

type BagProviderProps = {
  children: ReactNode;
  whatsappNumber: string | null;
};

export function BagProvider({ children, whatsappNumber }: BagProviderProps) {
  const [items, setItems] = useState<BagItem[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    setItems(readBagFromStorage(window.localStorage));
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    writeBagToStorage(window.localStorage, items);
  }, [items, hydrated]);

  const openBag = useCallback(() => setIsOpen(true), []);
  const closeBag = useCallback(() => setIsOpen(false), []);
  const toggleBag = useCallback(() => setIsOpen((value) => !value), []);

  const addItem = useCallback((input: BagItemInput) => {
    setItems((current) => addItemToBag(current, input));
    setIsOpen(true);
  }, []);

  const removeItem = useCallback((slug: string) => {
    setItems((current) => removeBagItem(current, slug));
  }, []);

  const updateQty = useCallback((slug: string, quantity: number) => {
    setItems((current) => updateBagItemQty(current, slug, quantity));
  }, []);

  const clearBag = useCallback(() => {
    setItems([]);
  }, []);

  const value = useMemo<BagContextValue>(() => {
    const message = buildBagWhatsappMessage(whatsappNumber, items);
    return {
      items,
      itemCount: bagItemCount(items),
      subtotalCents: bagSubtotalCents(items),
      whatsappNumber,
      isOpen,
      openBag,
      closeBag,
      toggleBag,
      addItem,
      removeItem,
      updateQty,
      clearBag,
      checkoutHref: message?.href ?? null,
    };
  }, [items, whatsappNumber, isOpen, openBag, closeBag, toggleBag, addItem, removeItem, updateQty, clearBag]);

  return <BagContext.Provider value={value}>{children}</BagContext.Provider>;
}

export function useBag(): BagContextValue {
  const context = useContext(BagContext);
  if (!context) {
    throw new Error('useBag must be used within a BagProvider');
  }
  return context;
}

export function useBagOptional(): BagContextValue | null {
  return useContext(BagContext);
}
