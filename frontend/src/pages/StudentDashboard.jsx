import {
  faClipboardList,
  faFileCirclePlus,
  faRotateRight,
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import gsap from 'gsap';
import { ArrowRight, Plus } from 'lucide-react';
import { studentApi } from '../api/endpoints.js';
import AnimatedCounter from '../components/AnimatedCounter.jsx';
import AvatarCircle from '../components/AvatarCircle.jsx';
import {
  IssueActionButtons,
  IssueDeleteConfirmModal,
} from '../components/ComplaintActions.jsx';
import IssueCard from '../components/IssueCard.jsx';
import IssueDetailModal from '../components/IssueDetailModal.jsx';
import StatCardsGrid from '../components/StatCardsGrid.jsx';
import { useAuth } from '../store/AuthContext.jsx';
import { useToast } from '../store/ToastContext.jsx';
import { animateEntrance, animateFloat } from '../utils/animations.js';
import { useIssueActions } from '../utils/useIssueActions.js';

export default function StudentDashboard() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [stats, setStats] = useState(null);
  const [recentComplaints, setRecentComplaints] = useState([]);
  const [loading, setLoading] = useState(true);

  const [detailIssue, setDetailIssue] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const containerRef = useRef(null);
  const floatPillRef = useRef(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const dashData = await studentApi.getDashboard();
      setStats(dashData.stats || null);
      setRecentComplaints(dashData.recentComplaints || []);
    } catch (err) {
      toast.apiError(err, 'Failed to load student overview');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    const ctx = gsap.context(() => {
      animateEntrance(containerRef.current, '.gsap-stagger', { stagger: 0.065 });
      animateFloat(floatPillRef.current, -7, 2.8);
    }, containerRef);
    return () => ctx.revert();
  }, []);

  useEffect(() => {
    let active = true;
    studentApi
      .getDashboard()
      .then((dashData) => {
        if (!active) return;
        setStats(dashData.stats || null);
        setRecentComplaints(dashData.recentComplaints || []);
      })
      .catch((err) => {
        if (active) {
          toast.apiError(err, 'Failed to load student overview');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [toast]);

  const issueActions = useIssueActions({
    role: 'STUDENT',
    onDelete: async (deletedIssueId) => {
      setRecentComplaints((prev) =>
        prev.filter((item) => item.id !== deletedIssueId)
      );
      setDetailIssue((prev) => (prev?.id === deletedIssueId ? null : prev));
      await loadOverview();
    },
  });

  const openIssueDetail = async (issueId) => {
    setDetailLoading(true);
    setDetailIssue(null);
    try {
      const detail = await studentApi.getIssueById(issueId);
      setDetailIssue(detail);
    } catch (err) {
      toast.apiError(err, 'Failed to load complaint details');
    } finally {
      setDetailLoading(false);
    }
  };

  const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ');
  const profileBits = [
    fullName || null,
    user?.rollNo ? `Roll #${user.rollNo}` : null,
    user?.department,
    user?.course,
  ].filter(Boolean);

  return (
    <div ref={containerRef} className="space-y-5">
      {/* Reference-style Hero Card + Overlapping Floating Pill */}
      <div className="grid gap-5 lg:grid-cols-12">
        <div className="gsap-stagger relative pr-5 sm:pr-7 lg:col-span-7">
          <div className="dcp-card-sand flex h-full flex-col justify-between rounded-[32px] p-6 pr-20 sm:p-7 sm:pr-24">
            <div>
              <p className="text-xs font-bold tracking-wider text-[#4D6080] uppercase">
                Student Overview
              </p>
              <div className="mt-1 flex flex-wrap items-baseline gap-3">
                <h1 className="text-4xl font-extrabold tracking-tight text-[#1F2A3C] sm:text-5xl">
                  <AnimatedCounter value={stats?.totalSubmitted ?? 0} />
                </h1>
                <span className="text-sm font-bold text-[#4D6080]">
                  submitted complaints
                </span>
              </div>
              {profileBits.length > 0 && (
                <p className="mt-2 break-words text-xs font-semibold text-[#4D6080]">
                  {profileBits.join(' • ')}
                </p>
              )}
            </div>

            <div className="mt-6 flex flex-wrap items-center gap-2.5">
              <Link
                to="/student/report-issue"
                className="dcp-btn-slate inline-flex items-center gap-2 rounded-2xl px-5 py-2.5 text-xs font-bold"
              >
                <FontAwesomeIcon icon={faFileCirclePlus} />
                <span>Report an Issue</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
              <button
                type="button"
                onClick={loadOverview}
                disabled={loading}
                className="inline-flex items-center gap-1.5 rounded-2xl bg-white/60 px-4 py-2.5 text-xs font-bold text-[#1F2A3C] transition hover:bg-white/90 disabled:opacity-60"
              >
                <FontAwesomeIcon icon={faRotateRight} />
                <span>{loading ? 'Refreshing...' : 'Refresh'}</span>
              </button>
            </div>
          </div>

          <div
            ref={floatPillRef}
            className="dcp-floating-pill absolute right-0 top-1/2 flex -translate-y-1/2 flex-col items-center gap-2 rounded-full px-2 py-2.5 sm:px-2.5 sm:py-3"
          >
            <span className="text-[10px] font-bold text-[#4D6080]">Quick</span>
            {recentComplaints.slice(0, 3).map((item, idx) => (
              <button
                key={item.id}
                type="button"
                title={item.title}
                onClick={() => openIssueDetail(item.id)}
              >
                <AvatarCircle
                  name={item.title}
                  size="sm"
                  toneIndex={idx}
                  ringClass="ring-2 ring-white transition hover:scale-105"
                />
              </button>
            ))}
            <Link
              to="/student/report-issue"
              aria-label="Report new complaint"
              className="dcp-btn-flame inline-flex h-9 w-9 items-center justify-center rounded-full"
            >
              <Plus className="h-4 w-4 stroke-[2.5]" />
            </Link>
          </div>
        </div>

        {/* Recessed Latest Activity Card */}
        <div className="gsap-stagger dcp-card-slate flex flex-col justify-between gap-4 rounded-[32px] p-5 sm:p-6 lg:col-span-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-bold tracking-wider text-[#E9D9CA]/75 uppercase">
              Recently Reported
            </p>
            <Link
              to="/student/my-complaints"
              className="text-xs font-bold text-[#F4721E] hover:underline"
            >
              See all
            </Link>
          </div>

          {recentComplaints.length > 0 ? (
            <div className="flex gap-3 overflow-x-auto pb-1">
              {recentComplaints.slice(0, 5).map((item, idx) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openIssueDetail(item.id)}
                  className="group flex shrink-0 flex-col items-center gap-1.5"
                >
                  <AvatarCircle
                    name={item.title}
                    size="lg"
                    toneIndex={idx + 1}
                    ringClass="ring-2 ring-[#E9D9CA]/40 transition group-hover:ring-[#F4721E]"
                  />
                  <span className="max-w-[68px] truncate text-[11px] font-semibold text-[#E9D9CA]/80 group-hover:text-white">
                    {item.title.split(' ')[0]}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <p className="rounded-2xl bg-[#36455E] p-4 text-xs text-[#E9D9CA]/68">
              Submit your first maintenance report to track its status here.
            </p>
          )}

          <div className="dcp-surface-recessed flex items-center justify-between rounded-2xl px-4 py-3 text-xs">
            <span className="font-semibold text-[#E9D9CA]/75">
              Active under review
            </span>
            <span className="rounded-full bg-[#F4721E] px-2.5 py-0.5 font-extrabold text-[#1B2433]">
              <AnimatedCounter value={stats?.underReview ?? 0} />
            </span>
          </div>
        </div>
      </div>

      {stats && (
        <div className="gsap-stagger">
          <StatCardsGrid
            items={[
              { label: 'Total Submitted', value: stats.totalSubmitted },
              { label: 'Under Review', value: stats.underReview },
              { label: 'Assigned', value: stats.assignedToWorker },
              { label: 'Admin Queue', value: stats.routedToAdmin },
              { label: 'Resolved', value: stats.resolved },
              { label: 'Rejected', value: stats.rejected },
            ]}
          />
        </div>
      )}

      <section className="gsap-stagger dcp-card-slate space-y-4 rounded-[32px] p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-extrabold text-[#F6EDE4]">
              Recent Complaints
            </h2>
            <p className="text-xs text-[#E9D9CA]/65">
              Tap any complaint to inspect its receipt ticket and history.
            </p>
          </div>
          <Link
            to="/student/my-complaints"
            className="dcp-btn-slate inline-flex items-center gap-1.5 rounded-full px-4 py-2 text-xs font-bold"
          >
            <FontAwesomeIcon icon={faClipboardList} />
            <span>View All Complaints</span>
          </Link>
        </div>

        {loading ? (
          <p className="py-8 text-center text-sm text-[#E9D9CA]/65">
            Loading overview data...
          </p>
        ) : recentComplaints.length === 0 ? (
          <p className="dcp-surface-recessed rounded-2xl py-8 text-center text-sm text-[#E9D9CA]/65">
            No complaints submitted yet.
          </p>
        ) : (
          <div className="space-y-3">
            {recentComplaints.map((issue) => (
              <IssueCard
                key={issue.id}
                issue={issue}
                viewerRole={user?.role}
                showDescription
                showId
                detailLabel="View Receipt"
                onOpenDetail={openIssueDetail}
                footerActions={
                  <IssueActionButtons
                    issue={issue}
                    role={user?.role}
                    controller={issueActions}
                  />
                }
              />
            ))}
          </div>
        )}
      </section>

      <IssueDetailModal
        issue={detailIssue}
        loading={detailLoading}
        viewerRole={user?.role}
        onClose={() => {
          setDetailIssue(null);
          setDetailLoading(false);
        }}
      />

      <IssueDeleteConfirmModal controller={issueActions} />
    </div>
  );
}
