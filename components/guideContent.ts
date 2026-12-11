/** The text of the "Cara pakai" screen. Describe only what the app really does. */
export interface GuideStep {
  task: string;
  how: string;
  /** Words to say to Trido. */
  say?: string;
  /** A request the teacher can send to the Asisten with one tap. */
  tryPrompt?: string;
  /** The same picture as the button being explained. */
  icon?: 'pen' | 'highlight' | 'erase' | 'select' | 'ask' | 'arrows' | 'undo' | 'tools' | 'voice' | 'menu';
}

export interface GuideSection {
  id: 'alur' | 'ajar' | 'suara' | 'papan' | 'akses';
  title: string;
  /** The steps happen in this order. */
  ordered?: boolean;
  steps: GuideStep[];
}

export const GUIDE: Record<'id' | 'en', GuideSection[]> = {
  id: [
    {
      id: 'alur',
      title: 'Alur mengajar',
      ordered: true,
      steps: [
        { task: 'Rencanakan', how: 'Tulis topik, kelas, dan lama pelajaran, lalu tekan "Siapkan dengan Trido". Panah di kiri atas membawa Anda kembali ke sini.', tryPrompt: 'Siapkan pelajaran fotosintesis untuk kelas 7' },
        { task: 'Siapkan', how: 'Periksa tiap bagian di kolom kiri. Tulis catatan guru di bawah papan, lalu tandai yang sudah diperiksa. Minta perubahan lewat Asisten.' },
        { task: 'Mengajar', how: 'Tekan "Mulai mengajar". Papan memenuhi layar dan menampilkan satu bagian tiap kali.' },
        { task: 'Ringkasan', how: 'Setelah "Selesai mengajar", lihat waktu yang terpakai, tulis catatan untuk pertemuan berikutnya, lalu simpan.' },
      ],
    },
    {
      id: 'ajar',
      title: 'Saat mengajar',
      steps: [
        { task: 'Pena', how: 'Tulis di atas papan atau kartu. Tekan sekali lagi untuk memilih warna dan tebal.', icon: 'pen' },
        { task: 'Stabilo', how: 'Sorot kata penting.', icon: 'highlight' },
        { task: 'Hapus', how: 'Menghapus coretan saja. Kartu tetap ada.', icon: 'erase' },
        { task: 'Pilih', how: 'Untuk menjawab kuis, menggeser, dan menekan tombol di kartu.', icon: 'select' },
        { task: 'Panah kiri dan kanan', how: 'Pindah bagian. Remote presentasi dan tombol panah papan ketik juga bisa.', icon: 'arrows' },
        { task: 'Tanya Trido', how: 'Minta penjelasan lebih sederhana atau contoh lain tanpa keluar dari kelas.', icon: 'ask' },
        { task: 'Urungkan', how: 'Membatalkan coretan terakhir.', icon: 'undo' },
        { task: 'Alat', how: 'Timer, presensi, roda acak, papan skor, dan alat lain.', icon: 'tools' },
        { task: 'Menu', how: 'Semua bagian, catatan guru, tukar sisi alat, kembali ke Siapkan, atau selesai.', icon: 'menu' },
      ],
    },
    {
      id: 'suara',
      title: 'Bicara dengan Trido',
      steps: [
        { task: 'Mendikte permintaan', how: 'Tekan tombol mik, bicara, lalu diam sebentar. Permintaan terkirim sendiri ke Asisten.' },
        { task: 'Tahan untuk bicara', how: 'Tahan Alt kanan, ucapkan perintahnya tanpa "Trido", lalu lepas. Paling tepat di kelas yang ramai.' },
        { task: 'Nyalakan pendengar', how: 'Tekan tombol "Hey Trido" di bilah bawah, izinkan mikrofon, lalu awali dengan "Trido". Boleh berhenti sebentar sesudahnya.' },
        { task: 'Menunjuk di papan', how: 'Garis bawahi, lingkari, atau sorot kata atau kartu. Sentuh kartu dulu bila ingin bilang "ini".', say: 'Trido, lingkari klorofil' },
        { task: 'Memilih yang lain atau menghapus tanda', how: 'Tanda bisa juga diketuk untuk menghapusnya.', say: 'Trido, yang lain · Trido, hapus tanda' },
        { task: 'Mengikuti alur pelajaran', how: 'Trido menunjukkan langkah berikutnya dan menunggu Anda.', say: 'Trido, lanjut · Trido, kembali' },
        { task: 'Mengatur kartu', how: 'Geser, rapikan, atau perbesar satu kartu.', say: 'Trido, rapikan papan · Trido, geser kartu kuis ke kanan' },
        { task: 'Membuka bagian aplikasi', how: 'Pengaturan, ekspor, riwayat, bagikan, panduan, Asisten, Mode Kelas, halaman.', say: 'Trido, buka pengaturan · Trido, tutup' },
        { task: 'Membuka alat kelas', how: 'Timer, absen, roda giliran, kalkulator, atau kuis.', say: 'Trido, timer 5 menit' },
        { task: 'Membatalkan', how: 'Membatalkan perubahan terakhir Trido.', say: 'Trido, batalkan' },
        { task: 'Menghentikan', how: 'Menghentikan Asisten atau permintaan yang belum terkirim.', say: 'Trido, berhenti · Trido, berhenti mendengarkan' },
        { task: 'Minta materi', how: 'Permintaan materi diteruskan ke Asisten setelah 2 detik; ucapkan "batal" bila salah.', say: 'Trido, jelaskan fotosintesis' },
      ],
    },
    {
      id: 'papan',
      title: 'Papan dan alat',
      steps: [
        { task: 'Menulis dan menghapus', how: 'Pena dan penghapus ada di bar bawah papan (tombol P dan E). Teks dengan tombol T.' },
        { task: 'Memilih dan memindahkan', how: 'Pakai alat Pilih (tombol V). Kartu digeser dengan menahan judulnya.' },
        { task: 'Melihat seluruh papan', how: 'Tekan "Lihat seluruh papan" di kolom kiri, atau ikon paskan di bar bawah. Cubit dua jari untuk memperbesar.' },
        { task: 'Halaman baru', how: 'Tekan + di bawah kolom kiri. Satu halaman untuk satu pelajaran.' },
        { task: 'Alat kelas', how: 'Tekan tiga titik di bar bawah: timer, presensi, roda acak, kalkulator, dan lainnya.' },
        { task: 'Menyimpan dan membagikan', how: 'Tekan "Simpan" di kanan atas. Riwayat, Ekspor, dan Bagikan ada di menu tiga titik.' },
      ],
    },
    {
      id: 'akses',
      title: 'Aksesibilitas',
      steps: [
        { task: 'Mengajar dari jauh layar', how: 'Nyalakan Mode Kelas di menu: huruf dan tombol menjadi lebih besar.' },
        { task: 'Mengajar tanpa sentuhan', how: 'Tombol "Hey Trido" menjalankan perintah suara; Mode Asistif menambah tombol besar.' },
        { task: 'Mendengarkan materi', how: 'Minta Trido membacakan isi kartu.', tryPrompt: 'Bacakan materi di papan' },
        { task: 'Memakai papan ketik', how: 'Tombol Tab berpindah antar tombol, Esc menutup layar yang terbuka.' },
      ],
    },
  ],
  en: [
    {
      id: 'alur',
      title: 'Lesson flow',
      ordered: true,
      steps: [
        { task: 'Plan', how: 'Type the topic, grade and length, then press "Siapkan dengan Trido". The arrow at the top left brings you back here.', tryPrompt: 'Prepare a photosynthesis lesson for grade 7' },
        { task: 'Prepare', how: 'Check each part in the left column. Write teacher notes under the board and mark what you have checked. Ask the Assistant for changes.' },
        { task: 'Teach', how: 'Press "Mulai mengajar". The board fills the screen and shows one part at a time.' },
        { task: 'Summary', how: 'After you finish, see the time used, note something for next time, and save.' },
      ],
    },
    {
      id: 'ajar',
      title: 'While teaching',
      steps: [
        { task: 'Pen', how: 'Write on the board or a card. Press again to choose colour and width.', icon: 'pen' },
        { task: 'Highlighter', how: 'Mark the important words.', icon: 'highlight' },
        { task: 'Eraser', how: 'Removes ink only. Cards stay.', icon: 'erase' },
        { task: 'Select', how: 'Answer a quiz, move things and press buttons on cards.', icon: 'select' },
        { task: 'Left and right arrows', how: 'Move between parts. A presentation remote or the arrow keys work too.', icon: 'arrows' },
        { task: 'Tanya Trido', how: 'Ask for a simpler explanation or another example without leaving the class.', icon: 'ask' },
        { task: 'Undo', how: 'Takes back the last stroke.', icon: 'undo' },
        { task: 'Tools', how: 'Timer, attendance, spin wheel, scoreboard and more.', icon: 'tools' },
        { task: 'Menu', how: 'All parts, teacher notes, swap the tool sides, go back to preparing, or finish.', icon: 'menu' },
      ],
    },
    {
      id: 'suara',
      title: 'Talk to Trido',
      steps: [
        { task: 'Dictate a request', how: 'Press the microphone, speak, then pause. The request goes to the Asisten by itself.' },
        { task: 'Hold to talk', how: 'Hold the right Alt key, say the command without "Trido", then let go. The surest way in a noisy room.' },
        { task: 'Turn on listening', how: 'Press "Hey Trido" on the bottom bar, allow the microphone, and start with "Trido". A short pause after it is fine.' },
        { task: 'Point at the board', how: 'Underline, circle or highlight words or a card. Touch a card first to say "this".', say: 'Trido, circle chlorophyll' },
        { task: 'Pick another match or remove marks', how: 'You can also tap a mark to remove it.', say: 'Trido, the other one · Trido, remove marks' },
        { task: 'Follow the lesson', how: 'Trido shows the next step and waits for you.', say: 'Trido, next · Trido, back' },
        { task: 'Arrange cards', how: 'Move, tidy up or focus a card.', say: 'Trido, tidy up the board · Trido, move this right' },
        { task: 'Open parts of the app', how: 'Settings, export, history, share, guide, assistant, pages.', say: 'Trido, open settings · Trido, close' },
        { task: 'Open a classroom tool', how: 'Timer, attendance, spin wheel, calculator or quiz.', say: 'Trido, timer 5 minutes' },
        { task: 'Undo', how: 'Takes back the last thing Trido changed.', say: 'Trido, undo' },
        { task: 'Stop', how: 'Stops the Assistant or a request not sent yet.', say: 'Trido, stop · Trido, stop listening' },
        { task: 'Ask for material', how: 'Content requests go to the Assistant after 2 seconds; say "cancel" if it heard wrong.', say: 'Trido, explain photosynthesis' },
      ],
    },
    {
      id: 'papan',
      title: 'Board and tools',
      steps: [
        { task: 'Write and erase', how: 'Pen and eraser are on the bar under the board (P and E). Text is T.' },
        { task: 'Select and move', how: 'Use the Select tool (V). Drag a card by its title.' },
        { task: 'See the whole board', how: 'Press "Lihat seluruh papan" in the left column, or the fit icon on the bar. Pinch to zoom.' },
        { task: 'New page', how: 'Press + under the left column. One page is one lesson.' },
        { task: 'Classroom tools', how: 'Press the three dots on the bar: timer, attendance, spin wheel, calculator and more.' },
        { task: 'Save and share', how: 'Press "Simpan" at the top right. History, Export and Share are in the three-dot menu.' },
      ],
    },
    {
      id: 'akses',
      title: 'Accessibility',
      steps: [
        { task: 'Teach away from the screen', how: 'Turn on Kelas Mode in the menu for bigger text and buttons.' },
        { task: 'Teach without touching', how: 'The "Hey Trido" button runs voice commands; Assistive Mode adds big buttons.' },
        { task: 'Hear the material', how: 'Ask Trido to read a card aloud.', tryPrompt: 'Read the material on the board aloud' },
        { task: 'Use a keyboard', how: 'Tab moves between buttons, Esc closes the open screen.' },
      ],
    },
  ],
};
