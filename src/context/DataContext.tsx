import { createContext, useState, useContext, ReactNode, useEffect, useRef, useCallback } from 'react';
import { Transaction, User } from '../types';
import { createSyncer, SyncData } from '../lib/changeset';
import { useProducts } from './ProductContext';
import { useSettings, INITIAL_SOUND_SETTINGS, INITIAL_POS_SETTINGS } from './SettingsContext';

// ... (Interface declarations for electronAPI remain the same) ...


interface DataContextType {
  transactions: Transaction[];
  users: User[];
  isDataLoaded: boolean;
  addTransaction: (transactionData: Omit<Transaction, 'id' | 'date'>) => string | null;
  voidTransaction: (id: string, voidedBy?: string) => boolean;
  addUser: (user: Omit<User, 'id' | 'createdAt'>) => Promise<{ success: boolean; message?: string }>;
  updateUser: (id: string, data: Partial<Omit<User, 'id' | 'createdAt' | 'password'>> & { password?: string }) => Promise<{ success: boolean; message?: string }>;
  deleteUser: (id: string) => boolean;
  findUserByUsername: (username: string) => User | undefined;
  bulkImportUsers: (usersToImport: User[]) => Promise<{ addedCount: number; updatedCount: number; skippedUsernameCount: number; failedCount: number }>;
}

const DataContext = createContext<DataContextType | undefined>(undefined);

export const DataProvider = ({ children }: { children: ReactNode }) => {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [users, setUsersState] = useState<User[]>([]);
  const [isDataLoaded, setIsDataLoaded] = useState<boolean>(false);
  const dataLoadedRef = useRef(false);

  // Get setters from new contexts
  const { setProducts, products, updateProductStock } = useProducts();
  const { setReceiptSettings, setCustomerDisplaySettings, setSoundSettings, setPosSettings, receiptSettings, customerDisplaySettings, soundSettings, posSettings } = useSettings();

  // Load initial data and populate all contexts
  useEffect(() => {
    const loadData = async () => {
      if (window.electronAPI) {
        try {
          const savedData = await window.electronAPI.readData();
          if (savedData) {
            setProducts(savedData.products || []);
            setTransactions(savedData.transactions || []);
            setUsersState(savedData.users || []);
            setReceiptSettings(savedData.receiptSettings);
            setCustomerDisplaySettings(savedData.customerDisplaySettings);
            // ✅ merge กับค่า default เสมอ กันกรณี soundSettings ใน DB ไม่ครบฟิลด์ (เสียงจะได้ไม่หาย)
            setSoundSettings({ ...INITIAL_SOUND_SETTINGS, ...(savedData.soundSettings || {}) });
            // merge กับ default เสมอ กันกรณี posSettings เก่าไม่มีฟิลด์ใหม่ (เช่น topUpAmounts)
            const mergedPos = { ...INITIAL_POS_SETTINGS, ...(savedData.posSettings || {}) };
            // migration: ปุ่มเติมเงินเวอร์ชันเก่าเป็นตัวเลขล้วน → แปลงเป็น { cost, profit }
            mergedPos.topUpAmounts = (mergedPos.topUpAmounts || []).map((a: unknown) =>
              typeof a === 'number' ? { cost: a, profit: 0 } : (a as { cost: number; profit: number })
            );
            setPosSettings(mergedPos);
            // จุดอ้างอิง "สิ่งที่อยู่ในฐานข้อมูลแล้ว" — ใช้ object ชุดเดียวกับที่ใส่ใน state
            // (ค่าตั้งค่าที่ถูก merge กับค่าเริ่มต้นจะต่างจากในฐานข้อมูล → ถูกบันทึกครั้งเดียวหลังโหลด ซึ่งไม่เป็นไร)
            pendingInitRef.current = {
              products: savedData.products || [],
              transactions: savedData.transactions || [],
              receiptSettings: savedData.receiptSettings,
              customerDisplaySettings: savedData.customerDisplaySettings,
              soundSettings: savedData.soundSettings,
              posSettings: savedData.posSettings,
            } as SyncData;
          }
        } catch (error) {
          // โหลดไม่สำเร็จ → ห้ามเปิดการบันทึกอัตโนมัติ ไม่งั้นข้อมูลว่างในหน้าจอจะไปลบข้อมูลจริงในฐานข้อมูล
          console.error('[DataContext] Error loading data:', error);
          alert('โหลดข้อมูลไม่สำเร็จ — ระบบจะไม่บันทึกอะไรทับข้อมูลเดิม\nกรุณาปิดแล้วเปิดโปรแกรมใหม่ หากยังเป็นอยู่ให้กู้คืนจากไฟล์สำรอง');
          setIsDataLoaded(true);
          return;
        }
      }
      setIsDataLoaded(true);
      dataLoadedRef.current = true;
    };
    loadData();
  }, [setProducts, setReceiptSettings, setCustomerDisplaySettings, setSoundSettings, setPosSettings]);

  const isCustomerDisplay = () => window.location.hash.startsWith('#/customer-display');

  // ข้อมูลล่าสุดของหน้าจอ (ตัวบันทึกอ่านจากที่นี่ตอนกำลังจะบันทึก)
  const latestDataRef = useRef<SyncData | null>(null);
  latestDataRef.current = { products, transactions, receiptSettings, customerDisplaySettings, soundSettings, posSettings } as SyncData;
  const pendingInitRef = useRef<SyncData | null>(null);
  const lastErrorAlertRef = useRef(0);

  // ตัวบันทึกทันที: ทุกครั้งที่ข้อมูลเปลี่ยน → บันทึกเฉพาะส่วนที่เปลี่ยนลงฐานข้อมูลทันที (ไม่มีการรอ)
  // ไฟดับ/โปรแกรมค้างหลังกดขาย บิลก็ไม่หาย เพราะบันทึกไปแล้วตั้งแต่ตอนกด
  const syncerRef = useRef<ReturnType<typeof createSyncer> | null>(null);
  if (!syncerRef.current) {
    syncerRef.current = createSyncer({
      getData: () => latestDataRef.current as SyncData,
      apply: (changes) => window.electronAPI!.applyChanges(changes),
      onError: (message) => {
        console.error('[DataContext] Save failed:', message);
        // แจ้งเตือนไม่เกินทุก 2 นาที (ระบบลองบันทึกใหม่ให้เองอัตโนมัติ)
        const nowTs = Date.now();
        if (nowTs - lastErrorAlertRef.current > 120000) {
          lastErrorAlertRef.current = nowTs;
          alert(`บันทึกข้อมูลไม่สำเร็จ: ${message}\nระบบจะลองบันทึกใหม่อัตโนมัติ — อย่าเพิ่งปิดโปรแกรม`);
        }
      },
    });
  }

  // เริ่มบันทึกได้หลังโหลดข้อมูลสำเร็จ และ state ถูกใส่ครบแล้วเท่านั้น
  // จอลูกค้าเป็นหน้าต่างแสดงผลอย่างเดียว — ไม่บันทึกเด็ดขาด
  useEffect(() => {
    if (!isDataLoaded || !dataLoadedRef.current || !window.electronAPI || isCustomerDisplay()) return;
    const syncer = syncerRef.current!;
    if (!syncer.isReady() && pendingInitRef.current) {
      syncer.init(pendingInitRef.current);
      pendingInitRef.current = null;
    }
    syncer.sync();
  }, [isDataLoaded, products, transactions, receiptSettings, customerDisplaySettings, soundSettings, posSettings]);

  // ตอนปิดโปรแกรม/ก่อนอัปเดต: รอจนบันทึกครบ
  useEffect(() => {
    window.electronAPI?.onFlushRequest?.(async () => {
      if (isCustomerDisplay()) return;
      try {
        await syncerRef.current?.flush();
      } catch (error) {
        console.error('[DataContext] Error flushing data:', error);
      }
    });
  }, []);

  const addTransaction = useCallback((transactionData: Omit<Transaction, 'id' | 'date'>): string | null => {
    if (!transactionData?.items?.length || !transactionData.cashierId) return null;
    const newTransaction: Transaction = { ...transactionData, id: `trans-${Date.now()}`, date: new Date().toISOString() };
    setTransactions(prev => [...prev, newTransaction]);
    return newTransaction.id;
  }, []);

  // ยกเลิก/คืนเงินบิล: คืนสต็อกสินค้าแต่ละรายการ แล้วทำเครื่องหมายว่าบิลถูกยกเลิก
  const voidTransaction = useCallback((id: string, voidedBy?: string): boolean => {
    const tx = transactions.find(t => t.id === id);
    if (!tx || tx.voided) return false;
    // คืนสต็อก (รายการที่ไม่ใช่สินค้าจริง เช่น เติมเงิน จะไม่พบ product → ข้ามไปเอง)
    tx.items.forEach(item => updateProductStock(item.id, item.quantity));
    setTransactions(prev => prev.map(t => t.id === id
      ? { ...t, voided: true, voidedAt: new Date().toISOString(), voidedBy }
      : t));
    return true;
  }, [transactions, updateProductStock]);

  const addUser = useCallback(async (userData: Omit<User, 'id' | 'createdAt'>): Promise<{ success: boolean; message?: string }> => {
    if (!window.electronAPI) {
      return { success: false, message: "Electron API not available." };
    }
    const result = await window.electronAPI.createUser(userData);
    if (result.success && result.user) {
      setUsersState(prev => [...prev, result.user!]);
    }
    return result;
  }, []);

  const updateUser = useCallback(async (id: string, dataToUpdate: Partial<Omit<User, 'id' | 'createdAt' | 'password'>> & { password?: string }): Promise<{ success: boolean; message?: string }> => {
    // ป้องกันไม่ให้ลดสิทธิ์ admin คนสุดท้าย (ต้องมี admin อย่างน้อย 1 คนเสมอ)
    if (dataToUpdate.role && dataToUpdate.role !== 'admin') {
      const target = users.find(u => u.id === id);
      const adminCount = users.filter(u => u.role === 'admin').length;
      if (target?.role === 'admin' && adminCount <= 1) {
        return { success: false, message: 'ต้องมีผู้ดูแลระบบอย่างน้อย 1 คน ไม่สามารถเปลี่ยนบทบาทได้' };
      }
    }

    if (!window.electronAPI?.updateUser) {
      // Fallback (เช่นรันบนเว็บ): อัปเดต state ในหน่วยความจำเท่านั้น (ไม่ hash รหัสผ่าน)
      let found = false;
      setUsersState(prev => prev.map(u => { if (u.id === id) { found = true; return { ...u, ...dataToUpdate }; } return u; }));
      return { success: found, message: found ? undefined : 'User not found.' };
    }

    const result = await window.electronAPI.updateUser(id, dataToUpdate);
    if (result.success && result.user) {
      setUsersState(prev => prev.map(u => (u.id === id ? result.user! : u)));
    }
    return result;
  }, [users]);

  const deleteUser = useCallback((id: string): boolean => {
    const userToDelete = users.find(u => u.id === id);
    if (!userToDelete) return false;

    // ป้องกันไม่ให้ลบ admin คนสุดท้าย (มิฉะนั้นจะล็อกตัวเองออกจากระบบ)
    if (userToDelete.role === 'admin') {
      const adminCount = users.filter(u => u.role === 'admin').length;
      if (adminCount <= 1) {
        console.warn('[DataContext] deleteUser: cannot delete the last admin account.');
        return false;
      }
    }

    // ลบในฐานข้อมูลทันที (main ตรวจซ้ำว่าไม่ใช่ผู้ดูแลระบบคนสุดท้าย)
    window.electronAPI?.deleteUser?.(id).then((res) => {
      if (res && !res.success) {
        alert(`ลบผู้ใช้ไม่สำเร็จ: ${res.error || ''}`);
        setUsersState(prev => (prev.some(u => u.id === id) ? prev : [...prev, userToDelete]));
      }
    });
    setUsersState(prev => prev.filter(u => u.id !== id));
    return true;
  }, [users]);

  const findUserByUsername = useCallback((username: string): User | undefined => users.find(u => u.username.toLowerCase() === username.toLowerCase()), [users]);

  const bulkImportUsers = useCallback(async (usersToImport: User[]): Promise<{ addedCount: number; updatedCount: number; skippedUsernameCount: number; failedCount: number }> => {
    let addedCount = 0;
    let failedCount = 0;
    let updatedCount = 0;
    let skippedUsernameCount = 0;

    // Use a local mutable snapshot so duplicate checks within the same batch are accurate.
    // React state (users) won't reflect additions mid-loop since setState is async.
    let currentUsers = [...users];

    for (const user of usersToImport) {
      const existingUserById = user.id ? currentUsers.find(u => u.id === user.id) : null;
      const existingUserByName = currentUsers.find(u => u.username === user.username);

      if (existingUserById) {
        // Update existing user
        const result = await updateUser(existingUserById.id, user);
        if (result.success) {
          currentUsers = currentUsers.map(u => u.id === existingUserById.id ? { ...u, ...user } : u);
          updatedCount++;
        } else {
          failedCount++;
        }
      } else if (existingUserByName) {
        // Skip: username already taken by a different account
        skippedUsernameCount++;
      } else {
        // Create new user
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        const { id, createdAt, ...userData } = user;
        const result = await addUser(userData);
        if (result.success) {
          // Add to local snapshot so subsequent iterations see this user
          currentUsers.push({ ...user });
          addedCount++;
        } else {
          // เช่น ไฟล์สำรองไม่มีรหัสผ่าน (ไฟล์ export ตัดรหัสผ่านออกเสมอ) → สร้างผู้ใช้ใหม่ไม่ได้
          failedCount++;
        }
      }
    }
    return { addedCount, updatedCount, skippedUsernameCount, failedCount };
  }, [users, addUser, updateUser]);

  const contextValue = {
    transactions, users, isDataLoaded,
    addTransaction, voidTransaction, addUser, updateUser,
    deleteUser, findUserByUsername, bulkImportUsers
  };

  return (
    <DataContext.Provider value={contextValue}>
      {children}
    </DataContext.Provider>
  );
};

export const useData = (): DataContextType => {
  const context = useContext(DataContext);
  if (context === undefined) throw new Error('useData must be used within a DataProvider');
  return context;
};