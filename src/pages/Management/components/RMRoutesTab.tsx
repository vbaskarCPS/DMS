// src/pages/Management/components/RMRoutesTab.tsx
import React, { useState, useEffect } from 'react';
import { Map, AlertCircle, X, CheckCircle } from 'lucide-react';
import { sessionService } from '../../../lib/sessionService';
import { TabStats } from '../RMLogbook';
import { Worker } from '../../../types';

interface RMRoutesTabProps {
  managerId: string;
  onStatsUpdate: (stats: TabStats) => void;
}

interface RouteDisplay {
    routeCode: string;
    totalBookings: number;
    prepaidCount: number;
    totalValue: number;
    assignedWorkerId: string | null;
}

const RMRoutesTab: React.FC<RMRoutesTabProps> = ({ managerId, onStatsUpdate }) => {
  const [routes, setRoutes] = useState<RouteDisplay[]>([]);
  const [contractors, setContractors] = useState<Worker[]>([]);
  const [selectedRoute, setSelectedRoute] = useState<string | null>(null);

  useEffect(() => {
      loadData();
      window.addEventListener('storageUpdated', loadData);
      return () => window.removeEventListener('storageUpdated', loadData);
  }, [managerId]);

  const loadData = () => {
      const routeCodes = sessionService.getManagerRoutes(managerId);
      const allBookings = sessionService.getManagerPendingBookings(managerId);
      const session = sessionService.getDailySession();
      
      const enrichedRoutes = routeCodes.map(code => {
          const routeBookings = allBookings.filter(b => b['Route Number'] === code);
          const assignedId = session?.routes.find(r => r.routeCode === code)?.assignedWorkerId || null;
          
          const value = routeBookings.reduce((sum, b) => {
              const price = parseFloat(String(b.Price).replace(/[^0-9.]/g, '')) || 0;
              return sum + price;
          }, 0);

          return {
              routeCode: code,
              totalBookings: routeBookings.length,
              prepaidCount: routeBookings.filter(b => b.Prepaid === 'x').length,
              totalValue: value,
              assignedWorkerId: assignedId
          };
      });

      // Sort: Unassigned first, then descending value
      enrichedRoutes.sort((a, b) => {
          if (!a.assignedWorkerId && b.assignedWorkerId) return -1;
          if (a.assignedWorkerId && !b.assignedWorkerId) return 1;
          return b.totalValue - a.totalValue;
      });

      setRoutes(enrichedRoutes);
      setContractors(sessionService.getManagerTeam(managerId));
      onStatsUpdate({ unassignedRoutes: enrichedRoutes.filter(r => !r.assignedWorkerId).length });
  };

  const handleAssign = (routeCode: string, workerId: string | null) => {
      // 1. Identify previous owner
      const route = routes.find(r => r.routeCode === routeCode);
      const currentOwnerId = route?.assignedWorkerId;

      // 2. Iterate ALL bookings in this route to handle split ownership
      const allBookings = sessionService.getManagerPendingBookings(managerId);
      const routeBookings = allBookings.filter(b => b['Route Number'] === routeCode);

      routeBookings.forEach(booking => {
          let isDone = false;
          
          if (currentOwnerId) {
              const prevSession = sessionService.getActiveLogsheetSession(currentOwnerId);
              isDone = prevSession?.dailyRouteStore.some(
                  b => b['Booking ID'] === booking['Booking ID'] && b.Completed === 'x'
              ) || false;
          }

          if (isDone && currentOwnerId) {
              // CASE A: Job is COMPLETED by Old Worker
              // We explicit set the "Contractor Number" to the Old Worker.
              // This ensures that even if we change the Route Owner below, 
              // the New Worker's list will ignore this job (via the updated getWorkerAssignments logic).
              sessionService.assignBookingToWorker(booking['Booking ID'], currentOwnerId);
          } else {
              // CASE B: Job is PENDING
              // 1. Move it to the New Worker
              sessionService.assignBookingToWorker(booking['Booking ID'], workerId);
              
              // 2. REMOVE it from the Old Worker's session (Clean up ghost entry)
              if (currentOwnerId) {
                  sessionService.removeBookingFromWorkerSession(currentOwnerId, booking['Booking ID']);
              }
          }
      });

      // 3. Finally, update the Global Route Ownership
      // This makes the route show as "Assigned to [New Worker]" on the dashboard
      sessionService.assignRouteToWorker(routeCode, workerId);

      setSelectedRoute(null);
  };

  const getContractorInitials = (id: string | null) => {
      if (!id) return '';
      const c = contractors.find(x => x.contractorId === id);
      return c ? `${c.firstName[0]}${c.lastName[0]}` : '?';
  };

  const getContractorName = (id: string) => {
      const c = contractors.find(x => x.contractorId === id);
      return c ? `${c.firstName} ${c.lastName}` : 'Unknown';
  };

  return (
    <div className="max-w-6xl mx-auto pb-12">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {routes.map(route => (
                <div 
                    key={route.routeCode} 
                    onClick={() => setSelectedRoute(route.routeCode)} 
                    className={`p-4 rounded-lg border cursor-pointer transition-all active:scale-[0.98] ${
                        route.assignedWorkerId 
                        ? 'bg-gray-800 border-gray-700 hover:border-gray-600' 
                        : 'bg-gray-800 border-red-900/50 hover:border-red-500/50'
                    }`}
                >
                    <div className="flex justify-between items-start mb-3">
                        <h3 className="text-xl font-bold text-white font-mono">{route.routeCode}</h3>
                        <div className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${route.assignedWorkerId ? 'bg-cps-blue text-white' : 'bg-gray-700 text-gray-500'}`}>
                            {getContractorInitials(route.assignedWorkerId)}
                        </div>
                    </div>
                    
                    <div className="space-y-1.5">
                        <div className="flex justify-between items-center text-xs">
                           <span className="text-gray-400">{route.totalBookings} Jobs</span>
                           {route.prepaidCount > 0 && <span className="text-green-400 font-bold">{route.prepaidCount} PP</span>}
                        </div>
                        
                        <div className="flex justify-between items-center text-xs mt-1">
                           <span className="bg-gray-700/50 px-1.5 py-0.5 rounded text-gray-300 font-mono">${route.totalValue.toFixed(0)}</span>
                           {!route.assignedWorkerId && <span className="text-red-400 italic">Unassigned</span>}
                        </div>
                        
                        {route.assignedWorkerId && (
                            <div className="text-xs text-green-400 truncate mt-1">
                                {getContractorName(route.assignedWorkerId)}
                            </div>
                        )}
                    </div>
                </div>
            ))}
        </div>

       {/* Modal */}
       {selectedRoute && (
        <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4 backdrop-blur-sm">
          <div className="bg-gray-900 rounded-lg p-4 w-full max-w-sm border border-gray-700 shadow-2xl">
             <div className="flex justify-between items-center mb-4 border-b border-gray-800 pb-3">
               <h3 className="text-lg font-bold text-white flex items-center gap-2">
                   <Map size={18} className="text-cps-blue"/> Assign {selectedRoute}
               </h3>
               <button onClick={() => setSelectedRoute(null)} className="p-1 hover:bg-gray-800 rounded-full"><X size={20} className="text-gray-400" /></button>
             </div>
             
             <div className="max-h-64 overflow-y-auto space-y-1 custom-scrollbar pr-1">
                <button onClick={() => handleAssign(selectedRoute, null)} className="w-full text-left px-3 py-3 text-red-400 hover:bg-red-900/10 rounded-lg text-sm flex items-center gap-2 mb-2 border border-transparent hover:border-red-900/30">
                   <AlertCircle size={16}/> Unassign Route
                </button>
                
                {contractors.map(c => (
                    <button key={c.contractorId} onClick={() => handleAssign(selectedRoute, c.contractorId)} className="w-full text-left px-3 py-2.5 rounded-lg flex justify-between items-center text-sm text-gray-200 hover:bg-gray-800 transition-colors">
                      <div className="flex items-center gap-3">
                          <div className="w-7 h-7 rounded-full bg-gray-700 flex items-center justify-center text-xs font-bold text-white border border-gray-600">
                              {c.firstName[0]}{c.lastName[0]}
                          </div>
                          <div className="flex flex-col">
                              <span className="font-medium leading-none">{c.firstName} {c.lastName}</span>
                              <span className="text-[10px] text-gray-500 font-mono mt-0.5">#{c.contractorId}</span>
                          </div>
                      </div>
                    </button>
                ))}
             </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default RMRoutesTab;