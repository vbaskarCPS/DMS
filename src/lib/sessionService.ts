// src/lib/sessionService.ts
import { format } from 'date-fns';
import {
  getStorageItem,
  setStorageItem,
  STORAGE_KEYS,
} from './localStorage';
import { 
  DailySessionData, 
  ManagementUser, 
  Worker, 
  LogsheetSession, 
  SessionStats,
  MasterBooking
} from '../types';

class SessionService {
  private static instance: SessionService;
  private constructor() {}
  public static getInstance(): SessionService {
    if (!SessionService.instance) SessionService.instance = new SessionService();
    return SessionService.instance;
  }

  // --- CORE STATE ---
  public getDailySession(): DailySessionData | null {
    return getStorageItem<DailySessionData | null>(STORAGE_KEYS.DAILY_SESSION_DATA, null);
  }

  public initializeDailySession(data: DailySessionData): void {
    setStorageItem(STORAGE_KEYS.DAILY_SESSION_DATA, data);
    
    // UPDATED: Pre-generate sessions for ALL workers immediately.
    // AND attach the Manager Name from the Workers tab import.
    const initialSessions: LogsheetSession[] = data.workers.map(worker => {
        
        // Resolve Manager Name
        let managerName: string | undefined;
        if (worker.assignedManagerId) {
            const manager = data.managers.find(m => m.userId === worker.assignedManagerId);
            if (manager) managerName = manager.name;
        }

        return {
            id: `sess_${worker.contractorId}_${Date.now()}`,
            workerId: worker.contractorId,
            managerName, // <--- Attached at creation
            date: data.date, 
            status: 'OPEN',
            dailyRouteStore: [], 
            financialStore: [],
            stats: this.getEmptyStats()
        };
    });

    setStorageItem(STORAGE_KEYS.LOGSHEET_SESSIONS, initialSessions); 
  }

  public clearSession(): void {
    localStorage.removeItem(STORAGE_KEYS.DAILY_SESSION_DATA);
    localStorage.removeItem(STORAGE_KEYS.LOGSHEET_SESSIONS);
    localStorage.removeItem('current_user');
    window.location.reload();
  }

  // --- AUTH ---
  public authenticateRM(username: string, password: string): ManagementUser | null {
    const session = this.getDailySession();
    if (!session) return null;
    if (username === 'admin' && password === 'admin') {
      return { userId: 'admin', name: 'Administrator', username: 'admin', role: 'Admin' };
    }
    return session.managers.find(
      m => m.username.toLowerCase() === username.toLowerCase() && m.password === password
    ) || null;
  }

  public authenticateWorker(contractorId: string, password: string): Worker | null {
    const session = this.getDailySession();
    if (!session) return null;
    return session.workers.find(
      w => w.contractorId === contractorId && 
           w.firstName.toLowerCase() === password.toLowerCase()
    ) || null;
  }

  // --- DATA ACCESSORS ---
  public getManagerRoutes(managerId: string): string[] {
    const session = this.getDailySession();
    if (!session) return [];
    return session.routes.filter(r => r.managerId === managerId).map(r => r.routeCode);
  }

  public getManagerTeam(managerId: string): Worker[] {
    const session = this.getDailySession();
    if (!session) return [];
    return session.workers.filter(w => w.assignedManagerId === managerId);
  }

  public getManagerPendingBookings(managerId: string): MasterBooking[] {
    const session = this.getDailySession();
    if (!session) return [];
    const myRoutes = new Set(this.getManagerRoutes(managerId));
    return session.pendingBookings.filter(b => b['Route Number'] && myRoutes.has(b['Route Number']));
  }

  public getStreetsForRoute(routeCode: string): string[] {
      const session = this.getDailySession();
      if (!session) return [];
      const route = session.routes.find(r => r.routeCode === routeCode);
      return route && route.streets ? route.streets : [];
  }

  // --- GHOST ENTRY FIX & REASSIGNMENT LOGIC ---
  public getWorkerAssignments(workerId: string): MasterBooking[] {
    const session = this.getDailySession();
    if (!session) return [];

    const lsSession = this.getActiveLogsheetSession(workerId);
    
    // 1. Get routes assigned to this worker
    const assignedRoutes = new Set(
        session.routes
            .filter(r => r.assignedWorkerId === workerId)
            .map(r => r.routeCode)
    );

    // 2. Get Global Pending Jobs
    const globalJobs = session.pendingBookings.filter(b => {
        const routeMatch = b['Route Number'] && assignedRoutes.has(b['Route Number']);
        const explicitlyAssignedToMe = b['Contractor Number'] === workerId;
        const assignedToOther = b['Contractor Number'] && b['Contractor Number'] !== workerId;

        // If I own the route, I see the job UNLESS it's explicitly given to someone else
        if (routeMatch && !assignedToOther) return true;
        // If it's explicitly assigned to me, I see it
        if (explicitlyAssignedToMe) return true;

        return false;
    });

    const localJobs = lsSession?.dailyRouteStore || [];
    const localIds = new Set(localJobs.map(j => j['Booking ID']));
    
    const newGlobalJobs = globalJobs.filter(j => !localIds.has(j['Booking ID']));

    // FILTER OUT GHOSTS
    const completedTx = lsSession?.financialStore || [];
    const completedAsBookings = completedTx
        .filter(tx => !localIds.has(tx.jobId)) 
        .map(tx => ({
            'Booking ID': tx.jobId,
            'First Name': tx.customerName.split(' ')[0],
            'Last Name': tx.customerName.split(' ').slice(1).join(' '),
            'Full Address': tx.address,
            'Completed': 'x',
            'Status': 'completed',
            'Route Number': tx.routeCode,
            'Price': tx.displayPrice || tx.price.toString(),
            'Payment Method': tx.paymentMethod,
            'paymentBreakdown': (tx as any).paymentBreakdown, 
            'Prepaid': (tx as any).isPrepaid ? 'x' : undefined,
            'Log Sheet Notes': tx.itemDescription,
            isContract: ['Upgrade', 'Add-On'].includes(tx.type),
            isNewSale: tx.type === 'Sale',
            upsellMenuId: tx.refId
        } as MasterBooking));

    return [...localJobs, ...newGlobalJobs, ...completedAsBookings];
  }

  // --- LOGSHEET MANAGEMENT ---
  public getLogsheetSessions(): LogsheetSession[] {
    return getStorageItem<LogsheetSession[]>(STORAGE_KEYS.LOGSHEET_SESSIONS, []);
  }

  public getActiveLogsheetSession(workerId: string): LogsheetSession | undefined {
    return this.getLogsheetSessions().find(s => s.workerId === workerId && s.status === 'OPEN');
  }

  public startLogsheetSession(workerId: string): LogsheetSession {
    const sessions = this.getLogsheetSessions();
    const existing = sessions.find(s => s.workerId === workerId && s.status === 'OPEN');
    if (existing) return existing;

    const session = this.getDailySession();
    const date = session ? session.date : format(new Date(), 'yyyy-MM-dd');

    // NEW: Resolve Manager Name for Failsafe Starts
    let managerName: string | undefined;
    if (session) {
        const worker = session.workers.find(w => w.contractorId === workerId);
        if (worker && worker.assignedManagerId) {
             const manager = session.managers.find(m => m.userId === worker.assignedManagerId);
             if (manager) managerName = manager.name;
        }
    }
    
    const newSession: LogsheetSession = {
      id: `sess_${workerId}_${Date.now()}`,
      workerId,
      managerName, // <--- Attached
      date: date,
      status: 'OPEN',
      dailyRouteStore: [], 
      financialStore: [],
      stats: this.getEmptyStats()
    };

    sessions.push(newSession);
    setStorageItem(STORAGE_KEYS.LOGSHEET_SESSIONS, sessions);
    return newSession;
  }

  public updateLogsheetSession(sessionId: string, updates: Partial<LogsheetSession>): void {
    const sessions = this.getLogsheetSessions();
    const index = sessions.findIndex(s => s.id === sessionId);
    if (index !== -1) {
      sessions[index] = { ...sessions[index], ...updates };
      setStorageItem(STORAGE_KEYS.LOGSHEET_SESSIONS, sessions);
    }
  }

  // --- ACTIONS ---

  public assignRouteToWorker(routeCode: string, workerId: string | null): void {
    const session = this.getDailySession();
    if (!session) return;

    const route = session.routes.find(r => r.routeCode === routeCode);
    if (route) {
      route.assignedWorkerId = workerId;
      setStorageItem(STORAGE_KEYS.DAILY_SESSION_DATA, session);
      if (workerId) this.startLogsheetSession(workerId);
    }
  }

  public assignBookingToWorker(bookingId: string, workerId: string | null): void {
    const session = this.getDailySession();
    if (!session) return;

    const booking = session.pendingBookings.find(b => b['Booking ID'] === bookingId);
    if (booking) {
      booking['Contractor Number'] = workerId || undefined;
      setStorageItem(STORAGE_KEYS.DAILY_SESSION_DATA, session);
      
      if (workerId) {
          const lsSession = this.startLogsheetSession(workerId);
          if (!lsSession.dailyRouteStore.some(b => b['Booking ID'] === bookingId)) {
             lsSession.dailyRouteStore.push(booking as any);
             this.updateLogsheetSession(lsSession.id, { dailyRouteStore: lsSession.dailyRouteStore });
          }
      }
    }
  }

  public removeBookingFromWorkerSession(workerId: string, bookingId: string): void {
      const lsSession = this.getActiveLogsheetSession(workerId);
      if (lsSession) {
          const updatedStore = lsSession.dailyRouteStore.filter(b => b['Booking ID'] !== bookingId);
          if (updatedStore.length !== lsSession.dailyRouteStore.length) {
              this.updateLogsheetSession(lsSession.id, { dailyRouteStore: updatedStore });
          }
      }
  }

  // --- ADVANCED MATH ENGINE ---
  public recalculateStats(financials: any[], taxRate: number = 5): SessionStats { // DEFAULT 5% GST
      const stats = this.getEmptyStats();
      const taxDivisor = 1 + (taxRate / 100);

      financials.forEach(tx => {
          if (['Production', 'Sale', 'Upgrade'].includes(tx.type)) stats.stepCount++;
          if (['Upgrade', 'Add-On'].includes(tx.type)) stats.upsellCount++;

          // UPDATED: IOS COUNT LOGIC
          // Only increment if explicitly marked as IOS
          if (tx.paymentMethod === 'IOS') {
              stats.iosCount++;
          }

          const paymentMap: Record<string, number> = (tx as any).paymentBreakdown || { [tx.paymentMethod]: tx.price };

          Object.entries(paymentMap).forEach(([method, amount]) => {
              const val = Number(amount) || 0;
              
              const addToBucket = (val: number, isProd: boolean) => {
                  if (isProd) {
                      // FIX: Only treat as Flats if it is STRICTLY a Production job.
                      if ((tx.type === 'Production') && (tx.displayPrice?.startsWith('RJ') || tx.displayPrice?.startsWith('SP'))) {
                          stats.prodFlats += val;
                      }
                      else if (method.includes('Prepaid')) stats.prodPrepaid += val;
                      // UPDATED: Both Billed and IOS go to Billed Bucket (Collected Later)
                      else if (method.includes('Billed') || method === 'IOS') stats.prodBilled += val;
                      else if (method.includes('Cash')) stats.prodCash += val;
                      else if (method.includes('Cheque')) stats.prodCheque += val;
                      else if (method.includes('E-Transfer')) stats.prodETransfer += val;
                      else if (method.includes('Credit Card')) stats.prodCreditCard += val;
                  } else {
                      if (method.includes('Prepaid')) stats.upsellPrepaid += val;
                      else if (method.includes('Billed') || method === 'IOS') stats.upsellBilled += val;
                      else if (method.includes('Cash')) stats.upsellCash += val;
                      else if (method.includes('Cheque')) stats.upsellCheque += val;
                      else if (method.includes('E-Transfer')) stats.upsellETransfer += val;
                      else if (method.includes('Credit Card')) stats.upsellCreditCard += val;
                  }
              };

              if (tx.type === 'Production' || tx.type === 'Sale') {
                  addToBucket(val, true);
              } else if (tx.type === 'Add-On') {
                  addToBucket(val, false);
              } else if (tx.type === 'Upgrade') {
                  if (tx.isWestSplit) {
                      addToBucket(val * 0.20, true);
                      addToBucket(val * 0.80, false);
                      if (method.includes('Prepaid')) stats.prodPrepaidSplit += (val * 0.20);
                  } else {
                      addToBucket(val, false);
                  }
              }
          });
      });

      stats.prodGross = stats.prodPrepaid + stats.prodBilled + stats.prodCash + stats.prodCheque + stats.prodETransfer + stats.prodCreditCard + stats.prodFlats;
      const weightedProd = (stats.prodPrepaid * 0.5) + (stats.prodBilled * 0.5) + stats.prodCash + stats.prodCheque + stats.prodETransfer + stats.prodCreditCard + stats.prodFlats;
      
      stats.prodPayable = weightedProd / taxDivisor;
      stats.totalEQ = stats.prodPayable / 25; 
      stats.upsellGross = stats.upsellBilled + stats.upsellCash + stats.upsellCheque + stats.upsellETransfer + stats.upsellCreditCard + stats.upsellPrepaid;
      stats.upsellPayable = stats.upsellGross / taxDivisor;

      return stats;
  }

  public getEmptyStats(): SessionStats {
      return {
          prodPrepaid: 0, prodBilled: 0, prodCash: 0, prodCheque: 0, prodETransfer: 0, prodCreditCard: 0, prodFlats: 0, prodPrepaidSplit: 0,
          prodGross: 0, prodPayable: 0, totalEQ: 0,
          upsellCash: 0, upsellCheque: 0, upsellETransfer: 0, upsellCreditCard: 0, upsellBilled: 0, upsellPrepaid: 0,
          upsellGross: 0, upsellPayable: 0,
          stepCount: 0, upsellCount: 0, iosCount: 0
      };
  }
}

export const sessionService = SessionService.getInstance();