/**
 * The class list, kept on this device so attendance and the name wheel start with the real students.
 * Attendance marks belong to one day: on the next day the names stay and the marks are cleared.
 */
import type { StudentRecord } from '../components/AttendanceTool';

const KEY = 'trido_class_roster';

export interface ClassRoster {
  className?: string;
  students: StudentRecord[];
}

const today = (): string => new Date().toLocaleDateString('en-CA');

export const loadRoster = (): ClassRoster => {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!saved || !Array.isArray(saved.students)) return { students: [] };
    const students: StudentRecord[] = saved.date === today()
      ? saved.students
      : saved.students.map(({ status: _status, note: _note, ...student }: StudentRecord) => student);
    return { className: saved.className, students };
  } catch {
    return { students: [] };
  }
};

export const saveRoster = (roster: ClassRoster): void => {
  try {
    localStorage.setItem(KEY, JSON.stringify({ ...roster, date: today() }));
  } catch { /* storage full or blocked: the board still holds its own copy */ }
};
