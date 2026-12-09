import React from 'react';

const elements = [
  { num: 1, symbol: 'H', name: 'Hidrogen', type: 'nonmetal', col: 1, row: 1 },
  { num: 2, symbol: 'He', name: 'Helium', type: 'noble', col: 18, row: 1 },
  { num: 3, symbol: 'Li', name: 'Litium', type: 'alkali', col: 1, row: 2 },
  { num: 4, symbol: 'Be', name: 'Berilium', type: 'alkaline', col: 2, row: 2 },
  { num: 5, symbol: 'B', name: 'Boron', type: 'metalloid', col: 13, row: 2 },
  { num: 6, symbol: 'C', name: 'Karbon', type: 'nonmetal', col: 14, row: 2 },
  { num: 7, symbol: 'N', name: 'Nitrogen', type: 'nonmetal', col: 15, row: 2 },
  { num: 8, symbol: 'O', name: 'Oksigen', type: 'nonmetal', col: 16, row: 2 },
  { num: 9, symbol: 'F', name: 'Fluorin', type: 'halogen', col: 17, row: 2 },
  { num: 10, symbol: 'Ne', name: 'Neon', type: 'noble', col: 18, row: 2 },
  // A tiny subset for illustration
];

const getTypeColor = (type: string) => {
  switch(type) {
    case 'nonmetal': return 'bg-lime-100 text-lime-800 border-lime-200';
    case 'noble': return 'bg-cyan-100 text-cyan-800 border-cyan-200';
    case 'alkali': return 'bg-orange-100 text-orange-800 border-orange-200';
    case 'alkaline': return 'bg-amber-100 text-amber-800 border-amber-200';
    case 'metalloid': return 'bg-teal-100 text-teal-800 border-teal-200';
    case 'halogen': return 'bg-purple-100 text-purple-800 border-purple-200';
    default: return 'bg-ink/5 text-ink border-ink/15';
  }
};

export const PeriodicTableTool: React.FC = () => {
  return (
    <div className="flex flex-col h-full bg-white font-sans overflow-auto p-4 custom-scrollbar">
      <div className="bg-ink/3 border border-ink/10 rounded-2xl p-4 mb-4 text-center">
         <div className="font-extrabold text-ink text-lg">Tabel Periodik Mini</div>
         <div className="text-sm text-ink/65 mt-1">10 unsur pertama</div>
      </div>
      <div className="grid grid-cols-4 gap-2">
         {elements.map(el => (
           <div key={el.num} className={`relative p-2 rounded-xl border flex flex-col items-center justify-center aspect-square shadow-sm cursor-pointer hover:scale-105 transition-transform ${getTypeColor(el.type)}`}>
             <span className="text-xs font-bold opacity-50 absolute top-1 left-1.5">{el.num}</span>
             <span className="text-xl font-bold">{el.symbol}</span>
             <span className="text-xs font-semibold w-full text-center mt-1 leading-tight whitespace-nowrap">{el.name}</span>
           </div>
         ))}
      </div>
    </div>
  );
};
