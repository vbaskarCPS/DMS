// src/lib/exportService.ts
import * as XLSX from 'xlsx';
import { sessionService } from './sessionService';
import { LogsheetSession, Worker } from '../types';

export const generateSessionExport = () => {
  const dailySession = sessionService.getDailySession();
  const allSessions = sessionService.getLogsheetSessions();
  const dateStr = dailySession?.date || new Date().toISOString().split('T')[0];

  if (!dailySession) {
      alert("No active session data to export.");
      return;
  }

  // --- TAB 1: STATS ---
  const statsRows = allSessions.map(session => {
      const worker = dailySession.workers.find(w => w.contractorId === session.workerId);
      const stats = session.stats;
      const val = session.validation;

      // Determine Resolved Amounts (Actual vs System)
      const actualProdCash = val?.isValidated ? val.actualProdCash : stats.prodCash + stats.upsellCash; 
      // Note: PayoutContractor logic puts all cash difference into ProdCash.
      
      const actualProdCheque = val?.isValidated ? val.actualProdCheque : stats.prodCheque + stats.upsellCheque;
      const actualTotalEQ = val?.isValidated ? val.actualTotalEQ : stats.totalEQ;
      
      const finalPay = val?.finalCommission || 0;
      
      // Calculate Comm Components for Display
      const baseRate = 8.00;
      const alumniRate = worker?.alumniRate || 0;
      const silverRate = worker?.silverRate || 0;
      const payoutRate = baseRate + alumniRate + silverRate;
      const prodComm = actualTotalEQ * payoutRate;
      const upsellComm = stats.upsellPayable * 0.10;
      const iosComm = stats.iosCount * 5.00;
      const bonusTotal = (session.bonuses || []).reduce((a, b) => a + b.amount, 0);

      return {
          "Contractor ID": session.workerId,
          "First Name": worker?.firstName || '',
          "Last Name": worker?.lastName || '',
          "Manager": session.managerName || '',
          "Step Count": stats.stepCount,
          "IOSCount": stats.iosCount,
          
          "prodBilled": stats.prodBilled,
          "prodCash": actualProdCash, // Resolved
          "prodCheque": actualProdCheque, // Resolved
          "prodCreditCard": stats.prodCreditCard,
          "prodETransfer": stats.prodETransfer,
          "ProdFlats": stats.prodFlats,
          "prodPrepaid": stats.prodPrepaid,
          "prodPrepaidSplit": stats.prodPrepaidSplit,
          
          "ProdGross": stats.prodGross, // Note: This assumes system gross. If you want Actual Gross, calculate it here.
          "ProdPayable": stats.prodPayable,
          "totalEQ": actualTotalEQ, // Resolved

          "upsellCount": stats.upsellCount,
          "upsellCash": stats.upsellCash,
          "upsellCheque": stats.upsellCheque,
          "upsellCreditCard": stats.upsellCreditCard,
          "upsellETransfer": stats.upsellETransfer,
          "upsellPrepaid": stats.upsellPrepaid,
          "upsellGross": stats.upsellGross,
          "upsellPayable": stats.upsellPayable,

          "Payout rate": payoutRate,
          "Production Comm.": prodComm,
          "Upsell Commission": upsellComm,
          "IOS Commission": iosComm,
          "Machine Rental": val?.machineRental ? -10 : 0,
          "Deductions": 0, // Manual deductions aren't stored as a specific number field in validation currently, just net diff.
          "Bonuses": bonusTotal,
          "Final Pay": finalPay
      };
  });

  // --- TAB 2: BOOKINGS ---
  // Merge Pending Bookings with Status Updates from Workers
  const masterBookingsMap = new Map();
  
  // 1. Load initial pending
  dailySession.pendingBookings.forEach(b => {
      masterBookingsMap.set(b['Booking ID'], { ...b });
  });

  // 2. Overwrite with latest worker updates
  allSessions.forEach(session => {
      session.dailyRouteStore.forEach(job => {
          if (masterBookingsMap.has(job['Booking ID'])) {
             // Merge/Overwrite with latest status
             masterBookingsMap.set(job['Booking ID'], { 
                 ...masterBookingsMap.get(job['Booking ID']),
                 ...job,
                 'Worker Name': session.workerId // Track who did it
             });
          }
      });
  });

  const bookingRows = Array.from(masterBookingsMap.values()).map((b: any) => ({
      "Route #": b['Route Number'],
      "First Name": b['First Name'],
      "Last Name": b['Last Name'],
      "House #": b['House Number'],
      "Street Name": b['Street Name'],
      "Call 1st": b['Log Sheet Notes'],
      "Phone #": b['Home Phone'],
      "E-Mail": b['Email Address'],
      "Service Type": b['FO/BO/FP'],
      "PP": b['Prepaid'],
      "AER. AMT": b['Price'],
      "Completed/Cancelled": b['Status'] === 'completed' ? dateStr : (b['Status'] === 'cancelled' ? 'Cancelled' : ''),
      "Worker": b['Worker Name'] || b['Contractor Number'] || ''
  }));

  // --- TAB 3: LOGSHEETS (All Transactions) ---
  const logsheetRows: any[] = [];
  allSessions.forEach(session => {
      session.financialStore.forEach(tx => {
           // Helper to extract street #
           const addrParts = tx.address.split(' ');
           const streetNum = /^\d+$/.test(addrParts[0]) ? addrParts[0] : '';
           const streetName = /^\d+$/.test(addrParts[0]) ? addrParts.slice(1).join(' ') : tx.address;

           const row = {
               "Route #": tx.routeCode,
               "First Name": tx.customerName.split(' ')[0],
               "Last Name": tx.customerName.split(' ').slice(1).join(' '),
               "Street #": streetNum,
               "Street Name": streetName,
               "Phone Number": (tx as any).customerPhone || '',
               "Email Address": (tx as any).customerEmail || '',
               "Client Type": tx.type, // e.g. Production, Sale
               "Property Type": (tx as any).serviceType || '',
               "Notes": tx.itemDescription,
               "Price": tx.price,
               "Payment Type": tx.paymentMethod,
               "Contractor Name": tx.workerName
           };
           logsheetRows.push(row);
      });
  });

  // --- TAB 4: ACCOUNTS (Sensitive Info) ---
  const accountsRows = allSessions.flatMap(session => 
      session.financialStore
          .filter(tx => ['Credit Card', 'Cheque', 'Billed', 'E-Transfer'].includes(tx.paymentMethod))
          .map(tx => {
              const addrParts = tx.address.split(' ');
              const streetNum = /^\d+$/.test(addrParts[0]) ? addrParts[0] : '';
              const streetName = /^\d+$/.test(addrParts[0]) ? addrParts.slice(1).join(' ') : tx.address;

              let details = '';
              if (tx.paymentMethod === 'Credit Card') details = `CCD: ${tx.ccFullNumber || '***'}`;
              if (tx.paymentMethod === 'Billed') details = `INV: ${tx.invoiceNumber || ''}`;
              if (tx.paymentMethod === 'E-Transfer') details = `Email: ${tx.etransferEmail || ''}`;
              if (tx.paymentMethod === 'Cheque') details = `Chk: ${tx.chequeNumber || ''}`;

              return {
                 "Route #": tx.routeCode,
                 "First Name": tx.customerName.split(' ')[0],
                 "Last Name": tx.customerName.split(' ').slice(1).join(' '),
                 "Street #": streetNum,
                 "Street Name": streetName,
                 "Phone Number": (tx as any).customerPhone || '',
                 "Email Address": (tx as any).customerEmail || '',
                 "Client Type": tx.type,
                 "Property Type": (tx as any).serviceType || '',
                 "Notes": tx.itemDescription,
                 "Price": tx.price,
                 "Payment Type": tx.paymentMethod,
                 "Contractor Name": tx.workerName,
                 "Payment Type Details": details,
                 "Expiry": tx.ccExpiry || '',
                 "CVC": tx.ccCVC || ''
              };
          })
  );

  // --- BUILD WORKBOOK ---
  const wb = XLSX.utils.book_new();
  
  const wsStats = XLSX.utils.json_to_sheet(statsRows);
  XLSX.utils.book_append_sheet(wb, wsStats, "Stats");

  const wsBookings = XLSX.utils.json_to_sheet(bookingRows);
  XLSX.utils.book_append_sheet(wb, wsBookings, "Bookings");

  const wsLogsheets = XLSX.utils.json_to_sheet(logsheetRows);
  XLSX.utils.book_append_sheet(wb, wsLogsheets, "Logsheets");

  const wsAccounts = XLSX.utils.json_to_sheet(accountsRows);
  XLSX.utils.book_append_sheet(wb, wsAccounts, "Accounts");

  // WRITE FILE
  XLSX.writeFile(wb, `Data Out - ${dateStr}.xlsx`);
};