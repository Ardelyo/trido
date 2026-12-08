/**
 * Kurikulum Merdeka - structure summary used by the lesson planner.
 *
 * IMPORTANT: this file stores only the NAMES of phases, subjects and strands (elemen). It deliberately contains
 * NO Capaian Pembelajaran (CP) or Tujuan Pembelajaran (TP) wording: those are official texts and must be taken
 * from the source documents. Strand names below are a summary from memory of the public CP documents; subjects
 * whose strand names could not be confirmed carry a `catatan` saying so. Always verify with the official
 * BSKAP Kemendikdasmen documents before putting anything in a formal teaching module (modul ajar).
 */

export type FaseId = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export const CURRICULUM_SOURCE = 'Ringkasan struktur; verifikasi dengan dokumen resmi BSKAP Kemendikdasmen';

export interface Fase {
  id: FaseId;
  label: string;
  jenjang: 'SD/MI' | 'SMP/MTs' | 'SMA/MA/SMK';
  kelasMin: number;
  kelasMax: number;
  /** Human readable grade range, e.g. "Kelas 1-2 (SD/MI)". */
  kelasLabel: string;
}

export interface Mapel {
  id: string;
  nama: string;
  /** Phases in which this subject is taught (compulsory or optional). */
  fase: FaseId[];
  /** Strand names, either the same for every phase (array) or per phase. May be empty: the strand is then optional. */
  elemen: string[] | Partial<Record<FaseId, string[]>>;
  /** Free note shown to the teacher (e.g. "pilihan", "nama elemen umum - cek CP resmi"). */
  catatan?: string;
}

export const FASE_LIST: readonly Fase[] = [
  { id: 'A', label: 'Fase A', jenjang: 'SD/MI', kelasMin: 1, kelasMax: 2, kelasLabel: 'Kelas 1-2 (SD/MI)' },
  { id: 'B', label: 'Fase B', jenjang: 'SD/MI', kelasMin: 3, kelasMax: 4, kelasLabel: 'Kelas 3-4 (SD/MI)' },
  { id: 'C', label: 'Fase C', jenjang: 'SD/MI', kelasMin: 5, kelasMax: 6, kelasLabel: 'Kelas 5-6 (SD/MI)' },
  { id: 'D', label: 'Fase D', jenjang: 'SMP/MTs', kelasMin: 7, kelasMax: 9, kelasLabel: 'Kelas 7-9 (SMP/MTs)' },
  { id: 'E', label: 'Fase E', jenjang: 'SMA/MA/SMK', kelasMin: 10, kelasMax: 10, kelasLabel: 'Kelas 10 (SMA/MA/SMK)' },
  { id: 'F', label: 'Fase F', jenjang: 'SMA/MA/SMK', kelasMin: 11, kelasMax: 12, kelasLabel: 'Kelas 11-12 (SMA/MA/SMK)' }
];

const ALL: FaseId[] = ['A', 'B', 'C', 'D', 'E', 'F'];
const SCIENCE_GENERIC = ['Pemahaman Konsep', 'Keterampilan Proses'];
const SOCIAL_NOTE = 'Nama elemen bersifat umum; cek CP resmi untuk rincian.';

export const MAPEL_LIST: readonly Mapel[] = [
  {
    id: 'agama',
    nama: 'Pendidikan Agama dan Budi Pekerti',
    fase: ALL,
    elemen: [],
    catatan: 'Elemen berbeda untuk setiap agama; sebutkan pada tujuan tambahan.'
  },
  {
    id: 'pancasila',
    nama: 'Pendidikan Pancasila',
    fase: ALL,
    elemen: ['Pancasila', 'Undang-Undang Dasar Negara Republik Indonesia Tahun 1945', 'Bhinneka Tunggal Ika', 'Negara Kesatuan Republik Indonesia']
  },
  {
    id: 'bahasa-indonesia',
    nama: 'Bahasa Indonesia',
    fase: ALL,
    elemen: ['Menyimak', 'Membaca dan Memirsa', 'Berbicara dan Mempresentasikan', 'Menulis']
  },
  {
    id: 'matematika',
    nama: 'Matematika',
    fase: ALL,
    elemen: {
      A: ['Bilangan', 'Aljabar', 'Pengukuran', 'Geometri', 'Analisis Data dan Peluang'],
      B: ['Bilangan', 'Aljabar', 'Pengukuran', 'Geometri', 'Analisis Data dan Peluang'],
      C: ['Bilangan', 'Aljabar', 'Pengukuran', 'Geometri', 'Analisis Data dan Peluang'],
      D: ['Bilangan', 'Aljabar', 'Pengukuran', 'Geometri', 'Analisis Data dan Peluang'],
      E: ['Bilangan', 'Aljabar dan Fungsi', 'Geometri', 'Analisis Data dan Peluang'],
      F: ['Bilangan', 'Aljabar dan Fungsi', 'Geometri', 'Analisis Data dan Peluang']
    },
    catatan: 'Nama elemen Fase E-F dapat berbeda; cek CP resmi.'
  },
  {
    id: 'bahasa-inggris',
    nama: 'Bahasa Inggris',
    fase: ['B', 'C', 'D', 'E', 'F'],
    elemen: ['Menyimak-Berbicara', 'Membaca-Memirsa', 'Menulis-Mempresentasikan'],
    catatan: 'Mata pelajaran pilihan di SD/MI.'
  },
  {
    id: 'pjok',
    nama: 'Pendidikan Jasmani, Olahraga, dan Kesehatan (PJOK)',
    fase: ALL,
    elemen: ['Keterampilan Gerak', 'Pengetahuan Gerak', 'Pemanfaatan Gerak', 'Pengembangan Karakter dan Internalisasi Nilai-nilai Gerak']
  },
  {
    id: 'seni',
    nama: 'Seni (Musik, Rupa, Teater, Tari)',
    fase: ALL,
    elemen: ['Mengalami', 'Menciptakan', 'Merefleksikan', 'Berpikir dan Bekerja Artistik', 'Berdampak']
  },
  {
    id: 'ipas',
    nama: 'Ilmu Pengetahuan Alam dan Sosial (IPAS)',
    fase: ['B', 'C'],
    elemen: ['Pemahaman IPAS (Sains dan Sosial)', 'Keterampilan Proses'],
    catatan: 'IPAS diajarkan mulai kelas 3 (Fase B).'
  },
  {
    id: 'ipa',
    nama: 'Ilmu Pengetahuan Alam (IPA)',
    fase: ['D'],
    elemen: ['Pemahaman IPA', 'Keterampilan Proses']
  },
  {
    id: 'ips',
    nama: 'Ilmu Pengetahuan Sosial (IPS)',
    fase: ['D'],
    elemen: SCIENCE_GENERIC,
    catatan: SOCIAL_NOTE
  },
  {
    id: 'informatika',
    nama: 'Informatika',
    fase: ['D', 'E', 'F'],
    elemen: [
      'Berpikir Komputasional',
      'Teknologi Informasi dan Komunikasi',
      'Sistem Komputer',
      'Jaringan Komputer dan Internet',
      'Analisis Data',
      'Algoritma dan Pemrograman',
      'Dampak Sosial Informatika',
      'Praktik Lintas Bidang'
    ]
  },
  { id: 'fisika', nama: 'Fisika', fase: ['E', 'F'], elemen: ['Pemahaman Fisika', 'Keterampilan Proses'] },
  { id: 'kimia', nama: 'Kimia', fase: ['E', 'F'], elemen: ['Pemahaman Kimia', 'Keterampilan Proses'] },
  { id: 'biologi', nama: 'Biologi', fase: ['E', 'F'], elemen: ['Pemahaman Biologi', 'Keterampilan Proses'] },
  { id: 'ekonomi', nama: 'Ekonomi', fase: ['E', 'F'], elemen: SCIENCE_GENERIC, catatan: SOCIAL_NOTE },
  { id: 'sosiologi', nama: 'Sosiologi', fase: ['E', 'F'], elemen: SCIENCE_GENERIC, catatan: SOCIAL_NOTE },
  { id: 'geografi', nama: 'Geografi', fase: ['E', 'F'], elemen: SCIENCE_GENERIC, catatan: SOCIAL_NOTE },
  { id: 'sejarah', nama: 'Sejarah', fase: ['E', 'F'], elemen: SCIENCE_GENERIC, catatan: SOCIAL_NOTE },
  {
    id: 'lainnya',
    nama: 'Mata pelajaran lain / muatan lokal',
    fase: ALL,
    elemen: [],
    catatan: 'Tulis nama mata pelajaran atau elemen pada topik / tujuan tambahan.'
  }
];

// ── Pure helpers ─────────────────────────────────────────────────────────────

export function getFase(id: string): Fase | undefined {
  return FASE_LIST.find((f) => f.id === id);
}

/** Phase for a school grade (1-12), or undefined outside Kurikulum Merdeka's SD-SMA range. */
export function faseForGrade(kelas: number): FaseId | undefined {
  if (!Number.isInteger(kelas)) return undefined;
  return FASE_LIST.find((f) => kelas >= f.kelasMin && kelas <= f.kelasMax)?.id;
}

export function getMapel(id: string): Mapel | undefined {
  return MAPEL_LIST.find((m) => m.id === id);
}

export function getMapelForFase(fase: string): Mapel[] {
  return MAPEL_LIST.filter((m) => (m.fase as string[]).includes(fase));
}

/** Strand names for a (phase, subject) pair; [] if the subject has none, is not taught in that phase, or is unknown. */
export function getElemen(fase: string, mapelId: string): string[] {
  const mapel = getMapel(mapelId);
  if (!mapel || !(mapel.fase as string[]).includes(fase)) return [];
  if (Array.isArray(mapel.elemen)) return [...mapel.elemen];
  return [...(mapel.elemen[fase as FaseId] ?? [])];
}

export interface CurriculumSelection {
  fase: string;
  mapel: string;
  elemen?: string;
}

/** Returns a list of problems (empty when the selection is a valid combination). */
export function validateSelection(sel: CurriculumSelection): string[] {
  const problems: string[] = [];
  const fase = getFase(sel.fase);
  if (!fase) problems.push('fase');
  const mapel = getMapel(sel.mapel);
  if (!mapel) problems.push('mapel');
  if (fase && mapel && !(mapel.fase as string[]).includes(fase.id)) problems.push('mapel-fase');
  if (fase && mapel && sel.elemen) {
    const list = getElemen(fase.id, mapel.id);
    if (list.length > 0 && !list.includes(sel.elemen)) problems.push('elemen');
  }
  return problems;
}
