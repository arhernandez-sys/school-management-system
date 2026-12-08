import {
  Box,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import { PrintLayout, EmptyState } from '@shared/components';
import type { ReactNode } from 'react';
import { formatSchoolDate, formatSchoolDateDayMonYear } from '@shared/utils/schoolDate';
import { genderLabel } from '@shared/types/enums';
import type { SchoolIdentity, Transcript, TranscriptSemester } from '../types';

/**
 * TranscriptDocument — the printable transcript, laid out to the client's
 * "BAJC TRANSCRIPT TEMPLATE" (Dec 2026):
 *
 *  - letterhead · student block (Student ID and SSN on the left, Status on the right);
 *  - every semester in chronological order, headed `Semester: August 2025 - December 2025`,
 *    as a bordered table of Course Code · Course Name · Credits · Letter Grade · Quality
 *    Points, closed by `Average · Total Credits · Total GPA`;
 *  - Cumulative GPA, `Given this 10th day of August 2026`, the Dean's signature line and
 *    the "official copy only when signed, sealed and dated" note;
 *  - an "Official Transcript" watermark on every printed page.
 *
 * The template brings back the Letter column D39 removed, and adds Quality Points; both
 * come from the server (`grade_point`, `quality_points`) so the page agrees with the GPA.
 * The academic-year grouping is gone: the template lists semesters flat, and a collapsed
 * year section did not print its contents.
 */
export interface TranscriptDocumentProps {
  data: Transcript;
}

const SERIF = 'Georgia, "Times New Roman", serif';
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** `2025-08-26` → `August 2025` (calendar date, no timezone conversion). */
function monthYear(iso: string | null | undefined): string {
  const m = /^(\d{4})-(\d{2})/.exec(iso ?? '');
  return m ? `${MONTHS[Number(m[2]) - 1]} ${m[1]}` : '';
}

/** 1 → 1st, 2 → 2nd, 11 → 11th, 22 → 22nd. */
function ordinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  return `${n}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th'}`;
}

/** An instant → `10th day of August 2026`, in the school's timezone. */
function givenOn(instant: string): string {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(formatSchoolDate(instant));
  return m ? `${ordinal(Number(m[1]))} day of ${MONTHS[Number(m[2]) - 1]} ${m[3]}` : '';
}

function semesterHeading(sem: TranscriptSemester): string {
  const from = monthYear(sem.semester.start_date);
  const to = monthYear(sem.semester.end_date);
  return from && to ? `${from} - ${to}` : sem.semester.name;
}

/**
 * The letterhead, in the client's template: logo, then the school name in bold over its
 * address / email / phone one per line, and "TRANSCRIPT OF GRADES" on the right.
 * `address` is printed with `pre-line`, so line breaks stored in the school profile
 * become separate lines.
 */
function TranscriptLetterhead({ school }: { school: SchoolIdentity }) {
  return (
    <Stack
      direction={{ xs: 'column', sm: 'row' }}
      spacing={2}
      sx={{ alignItems: { sm: 'flex-start' }, justifyContent: 'space-between' }}
    >
      <Stack direction="row" spacing={3} sx={{ alignItems: 'center' }}>
        {school.logo_url && (
          <Box
            component="img"
            src={school.logo_url}
            alt=""
            sx={{ height: 110, width: 110, objectFit: 'contain', flexShrink: 0 }}
          />
        )}
        <Box sx={{ fontFamily: SERIF }}>
          <Typography component="h1" sx={{ fontWeight: 700, fontSize: '1rem', fontFamily: SERIF }}>
            {school.name}
          </Typography>
          {school.address && (
            <Typography variant="body2" sx={{ whiteSpace: 'pre-line', fontFamily: SERIF }}>
              {school.address}
            </Typography>
          )}
          {school.email && (
            <Typography variant="body2" sx={{ fontFamily: SERIF }}>
              Email: {school.email}
            </Typography>
          )}
          {school.phone && (
            <Typography variant="body2" sx={{ fontFamily: SERIF }}>
              Tel: {school.phone}
            </Typography>
          )}
        </Box>
      </Stack>
      <Typography
        component="h2"
        sx={{
          fontSize: '1.6rem',
          fontWeight: 400,
          letterSpacing: 0.5,
          whiteSpace: 'nowrap',
          fontFamily: SERIF,
        }}
      >
        TRANSCRIPT OF GRADES
      </Typography>
    </Stack>
  );
}

/** One `Label: value` line of the student block. */
function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Typography variant="body2">
      <Box component="span" sx={{ fontWeight: 700 }}>
        {label}:
      </Box>{' '}
      {value}
    </Typography>
  );
}

const cellSx = {
  fontFamily: SERIF,
  fontSize: '0.85rem',
  border: '1px solid',
  borderColor: 'text.primary',
  py: 0.25,
  px: 0.75,
  bgcolor: 'transparent',
} as const;
const headSx = { ...cellSx, fontWeight: 700, lineHeight: 1.15, py: 0.75 } as const;

function SemesterBlock({ semester }: { semester: TranscriptSemester }) {
  return (
    <Box component="section" sx={{ mb: 3, px: { sm: 4 }, breakInside: 'avoid' }}>
      <Typography
        component="h4"
        sx={{ fontFamily: SERIF, fontWeight: 700, fontSize: '0.8rem', mb: 2 }}
      >
        Semester: {semesterHeading(semester)}
        {semester.is_current && (
          <Typography
            component="span"
            variant="caption"
            color="text.secondary"
            className="sis-print-hide"
            sx={{ ml: 1, fontWeight: 400 }}
          >
            ⊙ current · not yet finalized
          </Typography>
        )}
      </Typography>

      {semester.subjects.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ py: 1, fontFamily: SERIF }}>
          No recorded grades for this session.
        </Typography>
      ) : (
        <Table
          size="small"
          aria-label={`${semesterHeading(semester)} courses`}
          sx={{ borderCollapse: 'collapse', width: '100%' }}
        >
          <TableHead>
            <TableRow>
              <TableCell scope="col" align="center" sx={{ ...headSx, width: '16%' }}>
                Course Code
              </TableCell>
              <TableCell scope="col" align="center" sx={headSx}>
                Course Name
              </TableCell>
              <TableCell scope="col" align="center" sx={{ ...headSx, width: '11%' }}>
                Credits
              </TableCell>
              <TableCell scope="col" align="center" sx={{ ...headSx, width: '11%' }}>
                Letter Grade
              </TableCell>
              <TableCell scope="col" align="center" sx={{ ...headSx, width: '11%' }}>
                Quality Points
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {semester.subjects.map((row) => (
              <TableRow key={row.subject.id}>
                <TableCell sx={cellSx}>{row.subject.code}</TableCell>
                <TableCell sx={cellSx}>{row.subject.name}</TableCell>
                <TableCell align="center" sx={cellSx}>
                  {row.credits ?? ''}
                </TableCell>
                {/* D35 — an audited / withdrawn course prints its registry notation
                    (AU / W) where the letter would be: a permanent record must not
                    silently omit the course. It is outside the GPA, so no QP. */}
                <TableCell align="center" sx={cellSx}>
                  {row.notation ?? row.letter}
                </TableCell>
                <TableCell sx={cellSx}>
                  {row.quality_points != null ? formatQp(row.quality_points) : ''}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Typography sx={{ fontFamily: SERIF, fontSize: '0.85rem', mt: 0.25 }}>
        Average: {semester.term_average != null ? semester.term_average.toFixed(2) : '—'} Total
        Credits: {semester.total_credits}{' '}
        <Box component="span" sx={{ fontWeight: 700 }}>
          Total GPA: {semester.gpa != null ? semester.gpa.toFixed(2) : '—'}
        </Box>
      </Typography>
    </Box>
  );
}

/** `7.5` stays `7.5`, `11.25` stays `11.25`, `6.0` prints `6` — as on the template. */
function formatQp(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** CSS that applies only while this document is on screen. */
const TRANSCRIPT_PAGE_CSS = `
@media print {
  @page {
    size: letter;
    margin: 0.6in 0.6in 0.7in;
    @bottom-center {
      content: counter(page) " of " counter(pages);
      font: italic bold 9pt Georgia, "Times New Roman", serif;
      border-top: 1px solid #000;
    }
  }
}
`;

export function TranscriptDocument({ data }: TranscriptDocumentProps) {
  // `cumulative_average` / `total_credits` stay in the payload but are not printed (D39).
  const { student, school, years, cumulative_gpa, program_code, program_name, issued_at } = data;
  const date = (value: string | null) => (value ? formatSchoolDateDayMonYear(value) : '');

  // Oldest semester first, as on the template. `years` arrives newest-first with each
  // year's semesters in sequence order; reversing the years gives chronological order,
  // and the stable sort by start date corrects any term that falls outside its year.
  const semesters = [...years]
    .reverse()
    .flatMap((y) => y.semesters)
    .map((s, i) => ({ s, i }))
    .sort((a, b) => {
      const ad = a.s.semester.start_date;
      const bd = b.s.semester.start_date;
      if (ad && bd && ad !== bd) return ad < bd ? -1 : 1;
      return a.i - b.i;
    })
    .map(({ s }) => s);

  return (
    <PrintLayout
      schoolName={school.name}
      documentTitle="Academic Transcript"
      logoUrl={school.logo_url}
      header={<TranscriptLetterhead school={school} />}
      watermark="Official Transcript"
    >
      <style>{TRANSCRIPT_PAGE_CSS}</style>

      {/* Student header — the client's template. Every value comes from SIMS; an empty
          one prints blank rather than a placeholder. */}
      <Box
        sx={{
          display: 'grid',
          gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
          columnGap: 4,
          rowGap: 1,
          mb: 3,
          px: { sm: 2 },
        }}
      >
        <Stack spacing={0.25}>
          <Field label="Student's Name" value={student.full_name} />
          <Field label="Date of Birth" value={date(student.date_of_birth)} />
          <Field label="Gender" value={genderLabel(student.gender) ?? ''} />
          <Field label="Address" value={student.address ?? ''} />
          <Field label="Student ID" value={student.student_number} />
          <Field label="SSN" value={student.ssno ?? ''} />
        </Stack>
        <Stack spacing={0.25}>
          <Field label="Programme" value={program_name ?? program_code ?? ''} />
          <Field label="Date of Entry" value={date(student.date_of_entry) || 'No Data'} />
          <Field label="Date of Completion" value={date(student.date_of_completion) || 'No Data'} />
          <Field label="Date of Graduation" value={date(student.date_of_graduation) || 'No Data'} />
          <Field label="Status" value={student.status} />
        </Stack>
      </Box>

      {semesters.length === 0 ? (
        <EmptyState
          title="No academic records yet for this student"
          description="A transcript appears once the student has grades in at least one session."
          variant="card"
        />
      ) : (
        <>
          {semesters.map((sem) => (
            <SemesterBlock key={sem.semester.id} semester={sem} />
          ))}

          <Typography sx={{ fontFamily: SERIF, fontSize: '0.9rem', px: { sm: 4 }, mb: 4 }}>
            <Box component="span" sx={{ fontWeight: 700 }}>
              Cumulative GPA:
            </Box>{' '}
            {cumulative_gpa != null ? cumulative_gpa.toFixed(2) : '—'}
          </Typography>
        </>
      )}

      <Typography sx={{ fontFamily: SERIF, fontSize: '1.05rem', px: { sm: 4 }, mb: 8 }}>
        Given this {givenOn(issued_at)}
      </Typography>

      {/* Signature block — kept on one page with its note. */}
      <Box sx={{ breakInside: 'avoid', fontFamily: SERIF }}>
        <Box sx={{ display: 'inline-block', textAlign: 'center', ml: { sm: 6 } }}>
          <Box sx={{ borderTop: '1px solid', borderColor: 'text.primary', width: 160, mb: 0.5 }} />
          <Typography sx={{ fontFamily: SERIF, fontWeight: 700 }}>Dean</Typography>
        </Box>
        <Typography sx={{ fontFamily: SERIF, fontSize: '0.95rem' }}>
          *Official copy of academic record only when signed, sealed and dated.
        </Typography>
      </Box>
    </PrintLayout>
  );
}

export default TranscriptDocument;
