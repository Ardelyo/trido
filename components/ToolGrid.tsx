import React from 'react';
import { Activity, Calculator, CheckSquare, Clock, Dices, FileText, FlaskConical, FunctionSquare, HelpCircle, Trophy, Users } from 'lucide-react';
import { useStore } from '../store';
import { useTranslation } from '../utils/translations';
import { Button } from './ui/Button';

/**
 * The classroom tools, one list for the board bar and the teaching dock, so a tool is always in the
 * same place with the same name. Grouped by what the teacher wants to do.
 */
const GROUPS = [
  {
    title: 'Kelola kelas',
    tools: [
      { label: 'Timer', tKey: 'app_Timer', icon: Clock, key: 'toggleTimer' },
      { label: 'Presensi', tKey: 'app_Attendance', icon: Users, key: 'toggleAttendance' },
      { label: 'Roda acak', tKey: 'app_SpinWheel', icon: Dices, key: 'toggleSpinWheel' },
      { label: 'Papan skor', tKey: 'app_Scoreboard', icon: Trophy, key: 'toggleScoreboard' },
    ],
  },
  {
    title: 'Bantu pelajaran',
    tools: [
      { label: 'Kalkulator', tKey: 'app_Calculator', icon: Calculator, key: 'toggleCalculator' },
      { label: 'Grafik', tKey: 'app_MathGraph', icon: FunctionSquare, key: 'toggleMathGraph' },
      { label: 'Konversi', tKey: 'app_Conversion', icon: Activity, key: 'toggleUnitConverter' },
      { label: 'Periodik', tKey: 'app_Periodic', icon: FlaskConical, key: 'togglePeriodicTable' },
    ],
  },
  {
    title: 'Catat dan uji',
    tools: [
      { label: 'Catatan', tKey: 'app_Notes', icon: FileText, key: 'toggleNotes' },
      { label: 'Daftar tugas', tKey: 'app_Todo', icon: CheckSquare, key: 'toggleTodoList' },
      { label: 'Kuis', tKey: 'app_Quiz', icon: HelpCircle, key: 'toggleQuiz' },
    ],
  },
] as const;

export const ToolGrid: React.FC<{ onPick: () => void }> = ({ onPick }) => {
  const { t } = useTranslation();
  const english = useStore((s) => s.language) === 'en';
  return (
    <div className="space-y-2">
      {GROUPS.map((group) => (
        <div key={group.title} role="group" aria-label={group.title}>
          <p className="px-1 pb-1 text-xs font-semibold text-ink/65">{group.title}</p>
          <div className="grid grid-cols-4 gap-1">
            {group.tools.map((tool) => (
              <Button
                key={tool.key}
                variant="ghost"
                onClick={() => { useStore.getState()[tool.key](); onPick(); }}
                icon={<tool.icon size={22} className="text-trido" />}
                className="h-16 flex-col gap-1.5 rounded-control px-1 text-center text-xs whitespace-normal"
              >
                {english ? t(tool.tKey, tool.label) : tool.label}
              </Button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
};
