// src/pages/Management/PayoutContractor.tsx
import React, { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { 
  ArrowLeft, CheckCircle, AlertTriangle, CreditCard, Banknote, Calendar, Calculator, Truck
} from 'lucide-react';
import { sessionService } from '../../lib/sessionService';
import { LogsheetSession, Worker } from '../../types';

const PayoutContractor: React.FC = () => {
  const { contractorId } = useParams();
  const navigate = useNavigate();
  
  const [session, setSession] = useState<LogsheetSession | null>(null);
  const [worker, setWorker] = useState<Worker | null>(null);
  const [loading, setLoading] = useState(true);

  // --- FORM STATE ---
  // Cash Inputs
  const [cashBills, setCashBills] = useState('');
  const [cashChange, setCashChange] = useState('');
  
  // Cheque Input
  const [chequeAmount, setChequeAmount] = useState('');
  
  // Deductions & Rental
  const [deductions, setDeductions] = useState('');
  const [deductionNote, setDeductionNote] = useState('');
  const [machineRental, setMachineRental] = useState(false); 

  // Derived Inputs (Verified Amounts)
  const totalCashInput = (parseFloat(cashBills) || 0) + (parseFloat(cashChange) || 0);
  const totalChequeInput = parseFloat(chequeAmount) || 0;
  const totalDeductions = parseFloat(deductions) || 0;

  useEffect(() => {
    if (!contractorId) return;
    
    const daily = sessionService.getDailySession();
    const foundWorker = daily?.workers.find(w => w.contractorId === contractorId);
    const foundSession = sessionService.getActiveLogsheetSession(contractorId);

    if (foundWorker) setWorker(foundWorker);
    if (foundSession) {
        setSession(foundSession);
        // Pre-fill if already validated
        if (foundSession.validation) {
           setCashBills(foundSession.validation.verifiedCash.toString()); 
           setChequeAmount(foundSession.validation.verifiedCheque.toString());
           setMachineRental(foundSession.validation.machineRental); 
        }
    }
    setLoading(false);
  }, [contractorId]);

  if (loading) return <div className="p-10 text-white">Loading...</div>;
  if (!session || !worker) return <div className="p-10 text-white">Session not found.</div>;

  const stats = session.stats;

  // --- 1. SYSTEM TOTALS (Expected) ---
  // Defined exactly as requested: Production + Upsell
  const systemTotalCash = stats.prodCash + stats.upsellCash;
  const systemTotalCheque = stats.prodCheque + stats.upsellCheque;

  // --- 2. RESOLVE ACTUALS ---
  // We attribute any difference (Overage/Shortage) to Production.
  // Formula: ActualProd = VerifiedInput - SystemUpsell
  
  const systemUpsellCash = stats.upsellCash;
  const actualProdCash = totalCashInput - systemUpsellCash;
  
  const systemUpsellCheque = stats.upsellCheque;
  const actualProdCheque = totalChequeInput - systemUpsellCheque;

  // --- 3. RECONSTRUCT GROSS & EQ ---
  // Get the non-cash/cheque part of production (Credit, E-Transfer, Billed, Flats, etc.)
  const systemProdNonCash = stats.prodGross - stats.prodCash - stats.prodCheque;
  
  // Rebuild Gross using Actual Cash/Cheque + System Non-Cash
  const actualProdGross = systemProdNonCash + actualProdCash + actualProdCheque;
  
  // Tax & EQ (5% GST)
  const taxDivisor = 1.05; 
  const actualProdPayable = actualProdGross / taxDivisor;
  const actualTotalEQ = actualProdPayable / 25;

  // --- 4. COMMISSION CALCULATION ---
  
  // A. PRODUCTION COMMISSION (Base + Raises)
  const baseRate = 8.00;
  const alumniRate = worker.alumniRate || 0;
  const silverRate = worker.silverRate || 0;
  
  // Adds raises directly to the base rate
  const effectiveBaseRate = baseRate + alumniRate + silverRate;
  const productionPay = actualTotalEQ * effectiveBaseRate;

  // B. OTHER COMMISSIONS
  const upsellCommission = stats.upsellPayable * 0.10; // 10%
  const iosCommission = stats.iosCount * 5.00; // $5 per IOS
  const bonusTotal = (session.bonuses || []).reduce((sum, b) => sum + b.amount, 0);

  // C. DEDUCTIONS & FINAL
  const machineDeduction = machineRental ? 10.00 : 0;
  const grossPay = productionPay + upsellCommission + iosCommission + bonusTotal;
  const finalPay = grossPay - totalDeductions - machineDeduction;

  // --- 5. DIFFS FOR DISPLAY ---
  const cashDiff = totalCashInput - systemTotalCash;
  const chequeDiff = totalChequeInput - systemTotalCheque;
  
  // Validation Threshold (allow small floating point variances)
  const isCashMatch = Math.abs(cashDiff) < 0.05;
  const isChequeMatch = Math.abs(chequeDiff) < 0.05;

  // --- SAVE HANDLER ---
  const handleFinalize = () => {
      if (!session) return;

      const validationData = {
          isValidated: true,
          verifiedCash: totalCashInput,
          verifiedCheque: totalChequeInput,
          cashDiff,
          chequeDiff,
          
          // SAVE THE RESOLVED STATS
          actualProdCash,
          actualProdCheque,
          actualTotalEQ,
          
          finalCommission: finalPay,
          machineRental: machineRental, 
          managerName: 'Admin', 
          timestamp: new Date().toISOString()
      };

      sessionService.updateLogsheetSession(session.id, {
          validation: validationData
      });
      
      navigate('/admin/command-center'); 
  };

  return (
    <div className="flex flex-col h-screen bg-gray-900 text-gray-100 overflow-hidden">
      
      {/* HEADER */}
      <div className="bg-gray-800 border-b border-gray-700 p-4 shadow-md z-10">
        <div className="flex items-center justify-between max-w-7xl mx-auto w-full">
            <div className="flex items-center gap-4">
                <button onClick={() => navigate(-1)} className="p-2 hover:bg-gray-700 rounded-full transition-colors">
                    <ArrowLeft size={20} />
                </button>
                <div>
                    <h1 className="text-2xl font-bold text-white">{worker.firstName} {worker.lastName}</h1>
                    <div className="flex items-center gap-4 text-sm text-gray-400 font-mono mt-1">
                        <span className="bg-gray-700 px-2 py-0.5 rounded text-xs">ID: {worker.contractorId}</span>
                        <span>Steps: <b className="text-white">{stats.stepCount}</b></span>
                        <span>IOS: <b className="text-white">{stats.iosCount}</b></span>
                    </div>
                </div>
            </div>
            
            <div className="flex gap-6 text-right">
                 <div>
                    <div className="text-xs text-gray-500 uppercase font-bold">System EQ</div>
                    <div className="text-xl font-bold text-gray-400">
                        {stats.totalEQ.toFixed(2)}
                    </div>
                 </div>
                 <div>
                    <div className="text-xs text-gray-500 uppercase font-bold text-blue-400">Actual EQ</div>
                    <div className="text-xl font-bold text-blue-400">
                        {actualTotalEQ.toFixed(2)}
                    </div>
                 </div>
            </div>
        </div>
      </div>

      {/* SCROLLABLE CONTENT AREA */}
      <div className="flex-1 overflow-y-auto custom-scrollbar p-6">
        <div className="max-w-7xl mx-auto w-full space-y-6">

            {/* SECTION 1: DETAILED TRANSACTION HISTORY */}
            <div className="bg-gray-800 rounded-lg shadow-lg border border-gray-700 overflow-hidden">
                <div className="p-4 bg-gray-800 border-b border-gray-700 flex justify-between items-center">
                    <h2 className="text-lg font-bold flex items-center gap-2">
                        <Calendar size={18} className="text-blue-400"/> Transaction History
                    </h2>
                    <span className="text-xs text-gray-500">Includes Production, Sales & Upgrades</span>
                </div>
                
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                        <thead className="bg-gray-900 text-gray-400 uppercase text-xs font-bold">
                            <tr>
                                <th className="p-3">Type</th>
                                <th className="p-3">Customer</th>
                                <th className="p-3">Details</th>
                                <th className="p-3">Payment</th>
                                <th className="p-3 text-right">Amount</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-gray-700">
                            {session.financialStore.length === 0 ? (
                                <tr><td colSpan={5} className="p-8 text-center text-gray-500">No transactions recorded yet.</td></tr>
                            ) : (
                                session.financialStore.map((tx, idx) => (
                                    <tr key={idx} className="hover:bg-gray-750 transition-colors">
                                        <td className="p-3">
                                            <span className={`px-2 py-1 rounded text-[10px] font-bold uppercase
                                                ${tx.type === 'Production' ? 'bg-blue-900/50 text-blue-400' : 
                                                  tx.type === 'Sale' ? 'bg-green-900/50 text-green-400' : 'bg-purple-900/50 text-purple-400'}
                                            `}>
                                                {tx.type}
                                            </span>
                                        </td>
                                        <td className="p-3">
                                            <div className="font-bold text-gray-200">{tx.customerName}</div>
                                            <div className="text-xs text-gray-500 truncate max-w-[200px]">{tx.address}</div>
                                        </td>
                                        <td className="p-3 text-gray-300">
                                            {tx.itemDescription || '-'}
                                        </td>
                                        <td className="p-3">
                                            <div className="flex items-center gap-2">
                                                {tx.paymentMethod.includes('Cash') && <Banknote size={14} className="text-green-500"/>}
                                                {tx.paymentMethod.includes('Card') && <CreditCard size={14} className="text-purple-500"/>}
                                                <span>{tx.paymentMethod}</span>
                                            </div>
                                        </td>
                                        <td className="p-3 text-right font-mono font-bold text-gray-200">
                                            ${tx.price.toFixed(2)}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* SECTION 2: BOTTOM GRID (VALIDATION & PAYOUT) */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 pb-10">
                
                {/* LEFT: CASH & CHEQUE RECONCILIATION */}
                <div className="bg-gray-800 rounded-lg shadow-lg border border-gray-700 p-5">
                    <h3 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
                        <Banknote size={20} className="text-green-400"/> Cash & Cheque Validation
                    </h3>
                    
                    {/* CASH SECTION */}
                    <div className="bg-gray-900/50 p-4 rounded-lg border border-gray-700 mb-4">
                        <div className="flex justify-between mb-2">
                            <label className="text-sm font-bold text-gray-300">Cash Collected</label>
                            <span className="text-sm text-gray-400">System Total: ${systemTotalCash.toFixed(2)}</span>
                        </div>
                        
                        <div className="flex gap-4 mb-2">
                            <div className="flex-1">
                                <label className="text-[10px] text-gray-500 uppercase">Bills ($)</label>
                                <input 
                                    type="number" 
                                    value={cashBills}
                                    onChange={e => setCashBills(e.target.value)}
                                    className="w-full bg-gray-800 border border-gray-600 rounded p-2 text-white focus:border-green-500 outline-none font-mono"
                                    placeholder="0.00"
                                />
                            </div>
                            <div className="flex-1">
                                <label className="text-[10px] text-gray-500 uppercase">Change ($)</label>
                                <input 
                                    type="number" 
                                    value={cashChange}
                                    onChange={e => setCashChange(e.target.value)}
                                    className="w-full bg-gray-800 border border-gray-600 rounded p-2 text-white focus:border-green-500 outline-none font-mono"
                                    placeholder="0.00"
                                />
                            </div>
                        </div>

                        <div className={`text-sm flex justify-between items-center p-2 rounded ${isCashMatch ? 'bg-green-900/30 text-green-400' : 'bg-red-900/30 text-red-400'}`}>
                            <span>Actual Prod Cash: <b>${actualProdCash.toFixed(2)}</b></span>
                            <span className="font-mono font-bold">
                                {cashDiff > 0 ? '+' : ''}{cashDiff.toFixed(2)}
                            </span>
                        </div>
                    </div>

                    {/* CHEQUE SECTION */}
                    <div className="bg-gray-900/50 p-4 rounded-lg border border-gray-700">
                        <div className="flex justify-between mb-2">
                            <label className="text-sm font-bold text-gray-300">Cheques Collected</label>
                            <span className="text-sm text-gray-400">System Total: ${systemTotalCheque.toFixed(2)}</span>
                        </div>
                        <input 
                            type="number" 
                            value={chequeAmount}
                            onChange={e => setChequeAmount(e.target.value)}
                            className="w-full bg-gray-800 border border-gray-600 rounded p-2 text-white focus:border-blue-500 outline-none font-mono mb-2"
                            placeholder="0.00"
                        />
                         <div className={`text-sm flex justify-between items-center p-2 rounded ${isChequeMatch ? 'bg-green-900/30 text-green-400' : 'bg-red-900/30 text-red-400'}`}>
                            <span>Actual Prod Cheque: <b>${actualProdCheque.toFixed(2)}</b></span>
                            <span className="font-mono font-bold">
                                {chequeDiff > 0 ? '+' : ''}{chequeDiff.toFixed(2)}
                            </span>
                        </div>
                    </div>
                </div>

                {/* RIGHT: COMMISSION & PAYOUT */}
                <div className="bg-gray-800 rounded-lg shadow-lg border border-gray-700 p-5 flex flex-col justify-between">
                     <div>
                        <h3 className="text-lg font-bold text-white mb-4 flex items-center gap-2">
                            <Calculator size={20} className="text-blue-400"/> Commission Calculation
                        </h3>

                        <div className="space-y-3 text-sm">
                            
                            {/* 1. PRODUCTION PAY (Base + Raises Combined) */}
                            <div className="bg-gray-900/30 rounded p-3">
                                <div className="flex justify-between text-white font-bold mb-1">
                                    <span>Production Pay</span>
                                    <span className="font-mono">${productionPay.toFixed(2)}</span>
                                </div>
                                <div className="text-xs text-gray-400 flex flex-col gap-1">
                                    <div className="flex justify-between">
                                        <span>Actual EQ:</span>
                                        <span>{actualTotalEQ.toFixed(2)}</span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span>Base Rate:</span>
                                        <span>$8.00</span>
                                    </div>
                                    {alumniRate > 0 && (
                                        <div className="flex justify-between text-yellow-500">
                                            <span>+ Alumni Rate:</span>
                                            <span>${alumniRate.toFixed(2)}</span>
                                        </div>
                                    )}
                                    {silverRate > 0 && (
                                        <div className="flex justify-between text-gray-300">
                                            <span>+ Silver Rate:</span>
                                            <span>${silverRate.toFixed(2)}</span>
                                        </div>
                                    )}
                                    <div className="flex justify-between border-t border-gray-700 pt-1 mt-1 font-bold text-gray-300">
                                        <span>Effective Rate:</span>
                                        <span>${effectiveBaseRate.toFixed(2)} / EQ</span>
                                    </div>
                                </div>
                            </div>

                            {/* 2. OTHER COMMISSIONS */}
                            <div className="flex justify-between text-gray-400 px-2">
                                <span>Upsell Comm (10% of ${(stats.upsellPayable).toFixed(2)})</span>
                                <span className="text-white font-mono">${upsellCommission.toFixed(2)}</span>
                            </div>
                            
                            <div className="flex justify-between text-gray-400 px-2">
                                <span>IOS Comm ({stats.iosCount} × $5.00)</span>
                                <span className="text-white font-mono">${iosCommission.toFixed(2)}</span>
                            </div>

                            {bonusTotal > 0 && (
                                <div className="flex justify-between text-green-400 px-2">
                                    <span>Bonuses</span>
                                    <span className="font-mono">+${bonusTotal.toFixed(2)}</span>
                                </div>
                            )}

                            <div className="border-t border-gray-700 my-2 pt-2">
                                <label className="block text-xs text-red-400 mb-1">Deductions</label>
                                
                                {/* Machine Rental Toggle */}
                                <div className="flex items-center justify-between mb-2 bg-gray-900/50 p-2 rounded border border-gray-700">
                                    <div className="flex items-center gap-2">
                                        <Truck size={14} className="text-gray-400"/>
                                        <span className="text-xs text-gray-300">Machine Rental ($10)</span>
                                    </div>
                                    <label className="relative inline-flex items-center cursor-pointer">
                                        <input 
                                            type="checkbox" 
                                            checked={machineRental}
                                            onChange={(e) => setMachineRental(e.target.checked)}
                                            className="sr-only peer"
                                        />
                                        <div className="w-9 h-5 bg-gray-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-red-600"></div>
                                    </label>
                                </div>

                                <div className="flex gap-2">
                                    <input 
                                        type="text" 
                                        placeholder="Other Deduction Reason"
                                        value={deductionNote}
                                        onChange={e => setDeductionNote(e.target.value)}
                                        className="flex-1 bg-gray-900 border border-gray-600 rounded px-2 py-1 text-xs text-white"
                                    />
                                    <div className="relative w-24">
                                        <span className="absolute left-2 top-1 text-gray-500">$</span>
                                        <input 
                                            type="number" 
                                            value={deductions}
                                            onChange={e => setDeductions(e.target.value)}
                                            className="w-full bg-gray-900 border border-gray-600 rounded pl-4 pr-2 py-1 text-xs text-white text-right"
                                        />
                                    </div>
                                </div>
                            </div>
                        </div>
                     </div>

                     <div className="mt-6 pt-4 border-t border-gray-600">
                        <div className="flex justify-between items-center mb-4">
                            <span className="text-lg font-bold text-white">Final Payout</span>
                            <span className="text-2xl font-bold text-green-400 font-mono">${finalPay.toFixed(2)}</span>
                        </div>

                        <button 
                            onClick={handleFinalize}
                            disabled={!isCashMatch || !isChequeMatch}
                            className={`w-full py-3 rounded-lg font-bold text-lg flex items-center justify-center gap-2 shadow-lg transition-all
                                ${isCashMatch && isChequeMatch 
                                    ? 'bg-green-600 hover:bg-green-500 text-white hover:scale-[1.02]' 
                                    : 'bg-gray-700 text-gray-500 cursor-not-allowed'}
                            `}
                        >
                            <CheckCircle size={20}/>
                            {session.validation?.isValidated ? 'Update Payout' : 'Finalize & Paid'}
                        </button>
                        {(!isCashMatch || !isChequeMatch) && (
                            <p className="text-center text-xs text-red-400 mt-2 flex items-center justify-center gap-1">
                                <AlertTriangle size={12}/> Resolve cash/cheque differences to finalize
                            </p>
                        )}
                     </div>
                </div>
            </div>
        </div>
      </div>
    </div>
  );
};

export default PayoutContractor;