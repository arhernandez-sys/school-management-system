import { Box } from '@mui/material';
import { PageHeader, LoadingState, ErrorState } from '@shared/components';
import { useSelectedYear } from '@app/providers/YearContext';
import { useMyAttendance } from '../hooks/useAttendance';
import { StudentAttendanceView } from '../components/StudentAttendanceView';

/**
 * My Attendance (design-system §7 Module 8, student view) — the signed-in student's own
 * read-only attendance. Server-scoped to the caller (the student id is never taken from
 * the URL). The body is `StudentAttendanceView`, shared with the Dean's student profile.
 */
export function MyAttendanceScreen() {
  const { selectedYearId, selectedSemesterId, selectedPeriod } = useSelectedYear();
  const query = useMyAttendance(selectedYearId, selectedSemesterId);

  if (query.isLoading) return <LoadingState variant="page" label="Loading your attendance" />;
  if (query.isError || !query.data) return <ErrorState onRetry={() => void query.refetch()} />;

  return (
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {/* "this term" was hardcoded — it misdescribed every past period the switcher
          can reach. */}
      <PageHeader
        title="My attendance"
        subtitle={
          selectedPeriod
            ? `Your attendance record for ${selectedPeriod.label}.`
            : 'Your attendance record.'
        }
      />
      <StudentAttendanceView
        data={query.data}
        fillHeight
        emptyDescription={{
          all: 'Your attendance will appear here once your lecturers record it.',
          course: 'Attendance for this course will appear here once your lecturer records it.',
        }}
      />
    </Box>
  );
}

export default MyAttendanceScreen;
