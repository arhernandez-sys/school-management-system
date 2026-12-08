import { useMemo, useState } from 'react';
import { Link as RouterLink, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Alert,
  Box,
  Breadcrumbs,
  Button,
  Card,
  CardActionArea,
  CardContent,
  Chip,
  FormControlLabel,
  Grid,
  Link as MuiLink,
  MenuItem,
  Snackbar,
  Stack,
  Switch,
  TextField,
  Typography,
} from '@mui/material';
import EditIcon from '@mui/icons-material/Edit';
import SchoolOutlinedIcon from '@mui/icons-material/SchoolOutlined';
import GradingOutlinedIcon from '@mui/icons-material/GradingOutlined';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import PrintIcon from '@mui/icons-material/Print';
import EventAvailableOutlinedIcon from '@mui/icons-material/EventAvailableOutlined';
import {
  ConfirmDialog,
  DataTable,
  DetailTabs,
  EmptyState,
  ErrorState,
  LoadingState,
  ProfileLayout,
  StatusBadge,
  YearSelect,
  type DataTableColumn,
  type DetailTab,
} from '@shared/components';
import { useAuth } from '@features/auth/hooks/useAuth';
import { canWrite, isLecturerRole } from '@shared/auth/permissions';
import { apiErrorMessage, fieldErrorsFrom } from '@shared/api/errorMessages';
import { formatSchoolDate } from '@shared/utils/schoolDate';
import { ROUTES } from '@shared/constants/routes';
import {
  useDeleteStudent,
  useSetGradesWithheld,
  useSetStudentStatus,
  useStudentAssessments,
  useStudentDetail,
  useStudentYears,
  useUpdateStudent,
  useStudentDocuments,
  useReplaceStudentDocuments,
} from './hooks/useStudents';
import type { DocumentRow } from '@features/admissions/types';
import { StudentFormDialog } from './components/StudentFormDialog';
import { StudentProfileSummary } from './components/StudentProfileSummary';
import { StudentEnrollmentPanel } from './components/StudentEnrollmentPanel';
import { AcademicHistoryPanel } from './components/AcademicHistoryPanel';
import { AssessmentReportPrintDialog } from '@features/grades/components/AssessmentReportPrintDialog';
import { StudentAttendanceView } from '@features/attendance/components/StudentAttendanceView';
import { useStudentAttendance } from '@features/attendance/hooks/useAttendance';
import {
  STUDENT_STATUS_LABEL as STATUS_LABEL,
  STUDENT_STATUS_OPTIONS as STATUS_OPTIONS,
} from './constants';
import type {
  StudentAssessmentGroup,
  StudentAssessmentLine,
  StudentDetail,
  StudentWritePayload,
} from './types';
import type { StudentStatus } from '@shared/types/enums';

/**
 * Student detail (api-spec §5.3 GET /students/{id}). Header shows name · student # ·
 * status; DetailTabs:
 *  - Enrollment: current section, grade level, and enrollment date.
 *  - Grades & Assessments: subject-grouped assessments with the student's score +
 *    per-subject term grade (compute-on-read).
 *
 * Principal / secretary can edit, change status (422 invalid_transition surfaced), and
 * delete (409 has_academic_history surfaced). Scope is server-enforced.
 */
export function StudentDetailPage() {
  const { studentId } = useParams<{ studentId: string }>();
  const navigate = useNavigate();
  const { user } = useAuth();
  const canManage = user ? canWrite(user.role, 'students') : false;

  // Per-student year filter (local to this page): the dropdown lists only the years this
  // student was enrolled in; the choice persists to `?year=` and re-scopes the profile card,
  // Enrollment, and Grades & Assessments together.
  const [searchParams, setSearchParams] = useSearchParams();
  const yearsQuery = useStudentYears(studentId);
  const years = useMemo(() => yearsQuery.data ?? [], [yearsQuery.data]);
  const activeYearId = years.find((y) => y.status === 'active')?.id;
  const urlYear = searchParams.get('year') ?? undefined;
  const yearId = years.some((y) => y.id === urlYear) ? urlYear : (activeYearId ?? years[0]?.id);
  const yearName = years.find((y) => y.id === yearId)?.name;
  const changeYear = (id: string) => {
    const next = new URLSearchParams(searchParams);
    next.set('year', id);
    setSearchParams(next, { replace: true });
  };

  const detailQuery = useStudentDetail(studentId, yearId);
  const detail = detailQuery.data;

  const tabs = useMemo<DetailTab[]>(() => {
    if (!detail || !studentId) return [];
    // D32 (brief §4) — "grade information from the registration screens" is THIS tab, and
    // `GET /students/{id}/assessments` now 403s for the Registrar. Rendering it for them
    // would show an error panel where a tab used to be, which is worse than no tab.
    // D44 — was `role === 'principal' || role === 'teacher'`, which omitted `hod` and so
    // hid the Grades & Assessments tab from a Head of Department that
    // `students/router.py` explicitly grants it to. `isLecturerRole` is the helper D43
    // introduced to kill exactly this `role === 'teacher'` bug class.
    const canSeeGrades = user?.role === 'principal' || isLecturerRole(user?.role);
    // D42 §4 — the Academic history tab is Dean/Registrar only. Its endpoint
    // (`GET /students/{id}/academic-history`) is already `require_role(PRINCIPAL,
    // SECRETARY)`, so a Lecturer opening this tab got a 403 error panel where content
    // should be. The client asked for the tab to go for them, which is also what the
    // server was already saying.
    const canSeeAcademicHistory = user?.role === 'principal' || user?.role === 'secretary';
    return [
      {
        value: 'enrollment',
        label: 'Enrollment',
        icon: <SchoolOutlinedIcon fontSize="small" />,
        render: () => <StudentEnrollmentPanel student={detail} yearName={yearName} />,
      },
      ...(canSeeGrades
        ? [
            {
              value: 'grades',
              label: 'Grades & Assessments',
              icon: <GradingOutlinedIcon fontSize="small" />,
              render: () => (
                <>
                  {user?.role === 'principal' && (
                    <GradesWithheldControl
                      studentId={studentId}
                      withheld={Boolean(detail.grades_withheld)}
                    />
                  )}
                  <GradesTab
                    studentId={studentId}
                    yearId={yearId}
                    // Dean only: `GET /grades/assessment-report` is Dean + lecturers, and a
                    // lecturer's print is narrowed to their own courses server-side, which
                    // would make a "student report" here silently partial. The Registrar
                    // never reaches this tab (D32).
                    printFor={
                      user?.role === 'principal'
                        ? { name: detail.full_name, number: detail.student_number, yearName }
                        : undefined
                    }
                  />
                </>
              ),
            } as DetailTab,
          ]
        : []),
      ...(canSeeAcademicHistory
        ? [
            {
              // D30 §D12 — the tertiary view: programme, credits earned and remaining, the
              // cumulative GPA, and which courses count toward the current award. Derived on
              // every read, and NOT year-scoped: an award spans years by definition, so the
              // global year switcher deliberately does not narrow it.
              value: 'academic',
              label: 'Academic history',
              icon: <SchoolOutlinedIcon fontSize="small" />,
              render: () => <AcademicHistoryPanel studentId={studentId} />,
            } as DetailTab,
          ]
        : []),
      ...(user?.role === 'principal'
        ? [
            {
              // Dean only — `GET /attendance/students/{id}` is `require_role(PRINCIPAL)`.
              // Scoped to the year picked in this page's toolbar, like the other tabs.
              value: 'attendance',
              label: 'Attendance',
              icon: <EventAvailableOutlinedIcon fontSize="small" />,
              render: () => <AttendanceTab studentId={studentId} yearId={yearId} />,
            } as DetailTab,
          ]
        : []),
    ];
  }, [detail, studentId, yearId, yearName, user?.role]);

  if (detailQuery.isLoading) {
    return <LoadingState variant="page" label="Loading student" />;
  }
  if (detailQuery.isError) {
    return <ErrorState onRetry={() => void detailQuery.refetch()} />;
  }
  if (!detail) {
    return (
      <EmptyState
        variant="page"
        title="Student not found"
        description="This student may have been removed or you may not have access."
        action={{ label: 'Back to students', onClick: () => navigate(ROUTES.students) }}
      />
    );
  }

  const breadcrumbs = (
    <Breadcrumbs aria-label="Breadcrumb">
      <MuiLink component={RouterLink} to={ROUTES.students} underline="hover" color="inherit">
        Students
      </MuiLink>
      <Typography color="text.primary" variant="body2">
        {detail.full_name}
      </Typography>
    </Breadcrumbs>
  );

  return (
    <ProfileLayout
      title={detail.full_name}
      breadcrumbs={breadcrumbs}
      actions={canManage ? <StudentActions student={detail} /> : undefined}
      toolbar={
        years.length > 0 ? (
          <YearSelect
            value={yearId}
            onChange={changeYear}
            years={years}
            activeYearId={activeYearId}
            isLoading={yearsQuery.isLoading}
          />
        ) : undefined
      }
      summary={<StudentProfileSummary student={detail} />}
    >
      {tabs.length > 0 && <DetailTabs tabs={tabs} aria-label="Student detail sections" />}
    </ProfileLayout>
  );
}

/**
 * The Dean's per-student grade hold. With grades published school-wide, this keeps THIS
 * student on "grades not published" anyway. Rendered for the Dean only; the server's
 * `PUT /students/{id}/grades-withheld` is the boundary.
 */
function GradesWithheldControl({ studentId, withheld }: { studentId: string; withheld: boolean }) {
  const mutation = useSetGradesWithheld(studentId);
  return (
    <Box sx={{ mb: 2 }}>
      <FormControlLabel
        control={
          <Switch
            checked={withheld}
            disabled={mutation.isPending}
            onChange={(e) => mutation.mutate(e.target.checked)}
          />
        }
        label="Hide grades from this student"
      />
      <Typography variant="body2" color="text.secondary">
        {withheld
          ? 'This student cannot see their grades, even while grades are published to students.'
          : 'This student sees their grades whenever grades are published to students.'}
      </Typography>
      {mutation.isError && (
        <Alert severity="error" sx={{ mt: 1 }}>
          {apiErrorMessage(mutation.error, 'Could not update grade visibility.')}
        </Alert>
      )}
    </Box>
  );
}

/** The Dean's view of one student's attendance, across every course in the chosen year. */
function AttendanceTab({ studentId, yearId }: { studentId: string; yearId?: string }) {
  const query = useStudentAttendance(studentId, yearId);
  if (query.isLoading) {
    return <LoadingState variant="table" rows={4} label="Loading attendance" />;
  }
  if (query.isError || !query.data) {
    return <ErrorState onRetry={() => void query.refetch()} />;
  }
  return (
    <StudentAttendanceView
      data={query.data}
      emptyDescription={{
        all: "This student's attendance will appear here once lecturers record it.",
        course: 'Attendance for this course will appear here once the lecturer records it.',
      }}
    />
  );
}

/** "12 (A)" / "Not yet graded" — a subject group's per-term grade as display text. */
function termGradeText(group: StudentAssessmentGroup): string {
  const { numeric, letter } = group.term_grade;
  if (numeric == null) return 'Not yet graded';
  return `${numeric}${letter ? ` (${letter})` : ''}`;
}

/**
 * Grades & Assessments tab — a grid of SUBJECT CARDS (mirrors the Grades module). Clicking a
 * card drills into that subject's assessments (paginated, 10 per page); a back link returns
 * to the grid. Selection is local to the tab.
 */
function GradesTab({
  studentId,
  yearId,
  printFor,
}: {
  studentId: string;
  yearId?: string;
  /** Set → show "Print assessment report" (the Dean). */
  printFor?: { name: string; number: string; yearName?: string };
}) {
  const query = useStudentAssessments(studentId, yearId);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [printOpen, setPrintOpen] = useState(false);

  if (query.isLoading) {
    return <LoadingState variant="table" rows={4} label="Loading assessments" />;
  }
  if (query.isError) {
    return <ErrorState onRetry={() => void query.refetch()} />;
  }
  const groups = query.data?.items ?? [];
  if (groups.length === 0) {
    return (
      <EmptyState
        variant="card"
        title="No assessments yet"
        description="Assessments for this student's courses will appear here."
      />
    );
  }

  const selected = groups.find((g) => g.offering_id === selectedId) ?? null;

  return (
    <Box>
      {printFor && (
        <>
          <Stack direction="row" sx={{ justifyContent: 'flex-end', mb: 1.5 }}>
            <Button variant="outlined" startIcon={<PrintIcon />} onClick={() => setPrintOpen(true)}>
              Print assessment report
            </Button>
          </Stack>
          {/* Same D47 report the Grades page prints, narrowed to this student and the
              profile's selected year, laid out student-first (one page, every course). */}
          <AssessmentReportPrintDialog
            open={printOpen}
            onClose={() => setPrintOpen(false)}
            params={{ student_id: studentId, academic_year_id: yearId }}
            filterSummary={[
              `Student: ${printFor.name} (${printFor.number})`,
              ...(printFor.yearName ? [`Academic year: ${printFor.yearName}`] : []),
            ]}
            groupBy="student"
          />
        </>
      )}
      {selected ? (
        <SubjectAssessments group={selected} onBack={() => setSelectedId(null)} />
      ) : (
        <Grid container spacing={2}>
          {groups.map((group) => (
            <Grid item xs={12} sm={6} key={group.offering_id}>
              <SubjectCard group={group} onOpen={() => setSelectedId(group.offering_id)} />
            </Grid>
          ))}
        </Grid>
      )}
    </Box>
  );
}

/** One subject as a clickable card: name · term grade · assessment count. */
function SubjectCard({ group, onOpen }: { group: StudentAssessmentGroup; onOpen: () => void }) {
  const name = group.subject?.name ?? 'Unknown subject';
  const count = group.assessments.length;
  return (
    <Card sx={{ height: '100%' }}>
      <CardActionArea
        onClick={onOpen}
        aria-label={`Open ${name} assessments`}
        sx={{ height: '100%' }}
      >
        <CardContent>
          <Stack spacing={0.75}>
            <Typography variant="subtitle1" sx={{ fontWeight: 600 }} noWrap>
              {name}
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Term grade: {termGradeText(group)}
            </Typography>
            <Box sx={{ mt: 0.5 }}>
              <Chip
                size="small"
                variant="outlined"
                label={`${count} assessment${count === 1 ? '' : 's'}`}
              />
            </Box>
          </Stack>
        </CardContent>
      </CardActionArea>
    </Card>
  );
}

const BASE_ASSESSMENT_COLUMNS: DataTableColumn<StudentAssessmentLine>[] = [
  {
    field: 'title',
    headerName: 'Assessment',
    primary: true,
    render: (a) => <Typography variant="body2">{a.title}</Typography>,
  },
  {
    field: 'assessment_date',
    headerName: 'Date',
    render: (a) => (
      <Typography variant="body2">
        {a.assessment_date ? formatSchoolDate(a.assessment_date) : '—'}
      </Typography>
    ),
  },
  {
    field: 'score',
    headerName: 'Score',
    align: 'right',
    render: (a) => (
      <Typography variant="body2" color={a.auto_zero ? 'text.secondary' : undefined}>
        {a.score != null ? `${a.score} / ${a.max_score}` : a.auto_zero ? `0 / ${a.max_score}` : '—'}
      </Typography>
    ),
  },
  {
    field: 'status',
    headerName: 'Status',
    render: (a) => {
      if (a.status === 'graded') return <StatusBadge label="Graded" kind="success" />;
      // D47 — no mark by the time marking closed: it counts as 0.
      if (a.auto_zero) return <StatusBadge label="Not submitted (0)" kind="error" />;
      if (a.status === 'absent') return <StatusBadge label="Absent" kind="warning" />;
      if (a.status === 'excused' || a.status === 'exempt')
        return <StatusBadge label="Excused" kind="info" />;
      return <StatusBadge label="Pending" kind="neutral" />;
    },
  },
];

const ASSESSMENTS_PAGE_SIZE = 10;

/** Drill-down for one subject: back link, term grade, and its assessments (10 per page). */
function SubjectAssessments({
  group,
  onBack,
}: {
  group: StudentAssessmentGroup;
  onBack: () => void;
}) {
  const [page, setPage] = useState(0);
  const name = group.subject?.name ?? 'Unknown subject';
  const rows = group.assessments.slice(
    page * ASSESSMENTS_PAGE_SIZE,
    page * ASSESSMENTS_PAGE_SIZE + ASSESSMENTS_PAGE_SIZE,
  );

  return (
    <Box>
      <Button startIcon={<ArrowBackIcon />} onClick={onBack} sx={{ mb: 1 }}>
        All subjects
      </Button>
      <Stack
        direction="row"
        spacing={1}
        sx={{ mb: 1.5, alignItems: 'baseline', justifyContent: 'space-between', flexWrap: 'wrap' }}
      >
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
          {name}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          Term grade: {termGradeText(group)}
        </Typography>
      </Stack>
      <DataTable<StudentAssessmentLine>
        caption={`Assessments for ${name}`}
        columns={BASE_ASSESSMENT_COLUMNS}
        rows={rows}
        getRowId={(a) => a.id}
        page={page}
        pageSize={ASSESSMENTS_PAGE_SIZE}
        total={group.assessments.length}
        rowsPerPageOptions={[ASSESSMENTS_PAGE_SIZE]}
        onPageChange={setPage}
        onPageSizeChange={() => undefined}
        emptyTitle="No assessments"
        emptyDescription="No published assessments in this subject yet."
      />
    </Box>
  );
}

/** Header actions: edit, status change, delete — all principal/secretary only. */
function StudentActions({ student }: { student: StudentDetail }) {
  const navigate = useNavigate();
  const [editOpen, setEditOpen] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editFieldErrors, setEditFieldErrors] = useState<Record<string, string[]> | undefined>(
    undefined,
  );
  const [statusOpen, setStatusOpen] = useState(false);
  const [nextStatus, setNextStatus] = useState<StudentStatus>('Active');
  const [statusError, setStatusError] = useState<string | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const updateMut = useUpdateStudent(student.id);
  const docsQuery = useStudentDocuments(student.id, editOpen);
  const docsMut = useReplaceStudentDocuments(student.id);
  const statusMut = useSetStudentStatus(student.id);
  const deleteMut = useDeleteStudent();

  const handleEdit = (values: StudentWritePayload, documents?: DocumentRow[]) => {
    setEditError(null);
    setEditFieldErrors(undefined);
    // Enrollment + student_number are immutable on edit; send only benign profile
    // fields. `offering_ids` is create-only server-side (PATCH rejects it), so stripping it
    // here keeps the request valid rather than relying on the 422.
    //
    // D33 adds `program_id` to that list. The form already leaves it `undefined` on edit
    // and `JSON.stringify` drops undefined keys, so this is belt-and-braces — but the
    // server's `extra="forbid"` turns a leak into a 422 on an otherwise valid save, and a
    // programme CHANGE has to move `student_program_history` with it (§D12).
    const { student_number: _sn, offering_ids: _oids, program_id: _pid, ...patch } = values;
    void _sn;
    void _oids;
    void _pid;
    updateMut.mutate(patch, {
      onSuccess: async () => {
        // Section F saves second, and only when it was touched: the profile is the bigger
        // edit, and a checklist failure must not read as the profile having failed.
        if (documents) {
          try {
            await docsMut.mutateAsync(documents);
          } catch (err) {
            setEditError(
              `The profile was saved, but the document checklist was not: ${apiErrorMessage(err)}`,
            );
            return;
          }
        }
        setEditOpen(false);
        setToast('Student updated.');
      },
      onError: (err) => {
        setEditError(apiErrorMessage(err));
        setEditFieldErrors(fieldErrorsFrom(err));
      },
    });
  };

  const handleStatus = () => {
    setStatusError(null);
    statusMut.mutate(nextStatus, {
      onSuccess: () => {
        setStatusOpen(false);
        setToast(`Status changed to ${STATUS_LABEL[nextStatus]}.`);
      },
      onError: (err) => setStatusError(apiErrorMessage(err)),
    });
  };

  const handleDelete = () => {
    setDeleteError(null);
    deleteMut.mutate(student.id, {
      onSuccess: () => {
        setDeleteOpen(false);
        navigate(ROUTES.students);
      },
      onError: (err) => setDeleteError(apiErrorMessage(err)),
    });
  };

  return (
    <>
      <Stack direction="row" spacing={1}>
        <Button variant="outlined" startIcon={<EditIcon />} onClick={() => setEditOpen(true)}>
          Edit
        </Button>
        <Button
          variant="outlined"
          onClick={() => {
            setStatusError(null);
            // D34 vocabulary: the toggle flips between the two LIVE states.
            setNextStatus(student.status === 'Active' ? 'Inactive' : 'Active');
            setStatusOpen(true);
          }}
        >
          Change status
        </Button>
        <Button
          variant="outlined"
          color="error"
          onClick={() => {
            setDeleteError(null);
            setDeleteOpen(true);
          }}
        >
          Delete
        </Button>
      </Stack>

      <StudentFormDialog
        open={editOpen}
        student={student}
        submitting={updateMut.isPending || docsMut.isPending}
        documents={docsQuery.data}
        error={editError}
        fieldErrors={editFieldErrors}
        onSubmit={handleEdit}
        onClose={() => setEditOpen(false)}
      />

      <ConfirmDialog
        open={statusOpen}
        title="Change student status"
        description={
          <Box sx={{ mt: 1 }}>
            <TextField
              select
              label="New status"
              value={nextStatus}
              onChange={(e) => setNextStatus(e.target.value as StudentStatus)}
              fullWidth
              size="small"
            >
              {/* The selected value always stays an option. After applying, the student
                  refetches with the NEW status while the dialog is still fading out — so
                  filtering on `student.status` alone removed the chosen option mid-fade
                  and MUI warned "out-of-range value". */}
              {STATUS_OPTIONS.filter((st) => st !== student.status || st === nextStatus).map(
                (st) => (
                  <MenuItem key={st} value={st}>
                    {STATUS_LABEL[st]}
                  </MenuItem>
                ),
              )}
            </TextField>
          </Box>
        }
        confirmLabel="Apply"
        pending={statusMut.isPending}
        error={statusError}
        onConfirm={handleStatus}
        onCancel={() => setStatusOpen(false)}
      />

      <ConfirmDialog
        open={deleteOpen}
        title="Delete student?"
        destructive
        description={`Permanently delete ${student.full_name}? Students with grades or attendance on record cannot be deleted — set their status to withdrawn or transferred instead.`}
        confirmLabel="Delete"
        pending={deleteMut.isPending}
        error={deleteError}
        onConfirm={handleDelete}
        onCancel={() => setDeleteOpen(false)}
      />

      <Snackbar
        open={Boolean(toast)}
        autoHideDuration={5000}
        onClose={() => setToast(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        {toast ? (
          <Alert severity="success" onClose={() => setToast(null)} variant="filled">
            {toast}
          </Alert>
        ) : (
          <Box />
        )}
      </Snackbar>
    </>
  );
}

export default StudentDetailPage;
