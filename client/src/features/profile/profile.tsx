import { APP_VERSION } from "@/lib/config";
import { OWN_BIRTH_DATE_ENDPOINT, type OwnBirthDate } from "@shared/contracts/member-registration";
import { formatKoreanCalendarDate, koreaCalendarDay } from "@shared/domain/korea-date";
import { SITE_SHORT_NAME } from "@shared/site";
import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { useAuth } from "@/features/auth";

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { QueryError } from "@/components/query-error";
import { LogOut, Shield } from "lucide-react";
import { MembershipBadge } from "@/components/membership-badge";
import { AccountManagementDialog } from "./components/account-management-dialog";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import type { MembershipStatus } from "@shared/contracts";
import { PaymentSection } from "./components/payment-section";

export default function Profile() {
  const { user, logout } = useAuth();

  const [location, setLocation] = useLocation();
  const {
    data: membership,
    isError: membershipError,
    isFetching: membershipFetching,
    refetch: refetchMembership,
  } = useQuery<MembershipStatus>({
    queryKey: ["/api/membership/status"],
    enabled: !!user,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const birthDateQuery = useQuery<OwnBirthDate>({
    queryKey: [OWN_BIRTH_DATE_ENDPOINT],
    enabled: !!user,
    staleTime: 0,
    gcTime: 0,
  });

  // 페이지 로드 시 스크롤 처리
  useEffect(() => {
    const hash = window.location.hash;
    if (hash === "#payment-section") {
      // 회비 관리 섹션으로 스크롤
      setTimeout(() => {
        const element = document.getElementById("payment-section");
        if (element) {
          element.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }, 100);
    } else {
      // 일반 페이지 진입 시 최상단으로 스크롤
      window.scrollTo(0, 0);
    }
  }, [location]);

  if (!user) {
    return null;
  }

  const birthDate = birthDateQuery.data?.birthDate;
  const birthDatePlaceholder = birthDateQuery.isPending ? "불러오는 중…" : "미확인";
  const admissionPlaceholder = membershipError ? "조회 실패" : "불러오는 중…";

  return (
    <div className="member-screen">
      <div className="member-container">
        <div>
          <h1 className="mb-6 text-xl font-bold  md:text-3xl">내 정보</h1>

          <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-[18rem_minmax(0,1fr)] lg:grid-cols-[20rem_minmax(0,1fr)]">
            {/* Profile Card */}
            <Card className="min-w-0 shadow-sm md:col-start-1 md:row-start-1">
              <CardHeader className="text-center">
                <Avatar className="mx-auto mb-4 h-20 w-20">
                  {user.profileImage && <AvatarImage src={user.profileImage} alt="" />}
                  <AvatarFallback className="kakao text-2xl font-bold">
                    {user.name?.charAt(0) || "?"}
                  </AvatarFallback>
                </Avatar>
                <CardTitle className="break-words text-xl">{user.name}</CardTitle>
                <p className="text-muted-foreground">{user.academicLabel || "학적 정보 미등록"}</p>
                <dl className="space-y-1 text-sm">
                  <div className="flex flex-wrap justify-center gap-x-2">
                    <dt className="text-muted-foreground">소속 지부</dt>
                    <dd>{user.activityRegion || "미등록"}</dd>
                  </div>
                  <div className="flex flex-wrap justify-center gap-x-2">
                    <dt className="text-muted-foreground">소속·직함</dt>
                    <dd className="min-w-0 [overflow-wrap:anywhere]">
                      {user.affiliation || "미등록"}
                    </dd>
                  </div>
                </dl>
                <div className="flex items-center justify-center gap-2 flex-wrap">
                  {membershipError ? (
                    <QueryError
                      message="회원 등급을 불러오지 못했습니다."
                      onRetry={() => void refetchMembership()}
                      retrying={membershipFetching}
                    />
                  ) : (
                    membership && <MembershipBadge tier={membership.tier} />
                  )}
                </div>
              </CardHeader>
            </Card>

            {/* Account Info */}
            <Card className="min-w-0 shadow-sm md:col-start-2 md:row-start-1">
              <CardHeader>
                <CardTitle className="text-lg">계정 정보</CardTitle>
              </CardHeader>
              <CardContent className="grid grid-cols-1 gap-4 [overflow-wrap:anywhere] lg:grid-cols-2">
                <div>
                  <p className="text-sm text-gray-600 mb-1">이메일</p>
                  <p className="font-medium">{user.email}</p>
                </div>
                {user.phoneNumber && (
                  <div>
                    <p className="text-sm text-gray-600 mb-1">연락처</p>
                    <p className="font-medium">{user.phoneNumber}</p>
                  </div>
                )}
                <div>
                  <p className="text-sm text-gray-600 mb-1">생년월일</p>
                  {birthDateQuery.isError ? (
                    <QueryError
                      message="생년월일을 불러오지 못했습니다."
                      onRetry={() => void birthDateQuery.refetch()}
                      retrying={birthDateQuery.isFetching}
                    />
                  ) : (
                    <p className="font-medium">
                      {birthDate
                        ? `${formatKoreanCalendarDate(birthDate)} (양력)`
                        : birthDatePlaceholder}
                    </p>
                  )}
                </div>
                <div>
                  <p className="text-sm text-gray-600 mb-1">동문회 최초 입회일</p>
                  <p className="font-medium">
                    {membership?.firstAdmissionOn
                      ? formatKoreanCalendarDate(membership.firstAdmissionOn)
                      : membership
                        ? "기록 없음"
                        : admissionPlaceholder}
                  </p>
                </div>
                {membership?.readmittedOn && (
                  <div>
                    <p className="text-sm text-gray-600 mb-1">최근 재입회일</p>
                    <p className="font-medium">
                      {formatKoreanCalendarDate(membership.readmittedOn)}
                    </p>
                  </div>
                )}
                <div>
                  <p className="text-sm text-gray-600 mb-1">홈페이지 가입일</p>
                  <p className="font-medium">
                    {user.joinedAt
                      ? formatKoreanCalendarDate(koreaCalendarDay(new Date(user.joinedAt)))
                      : "기록 없음"}
                  </p>
                </div>
              </CardContent>
            </Card>

            <PaymentSection ledgerVerifiedThrough={membership?.ledgerVerifiedThrough} />

            {/* Actions */}
            <Card className="min-w-0 shadow-sm md:col-start-1 md:row-start-2">
              <CardContent className="p-4 space-y-2">
                <AccountManagementDialog user={user} />
                {user.isAdmin && (
                  <>
                    <Separator />
                    <Button
                      variant="ghost"
                      className="w-full justify-start text-blue-600"
                      onClick={() => setLocation("/admin")}
                    >
                      <Shield className="mr-3" size={20} />
                      관리자 패널
                    </Button>
                  </>
                )}
              </CardContent>
            </Card>

            {/* Logout */}
            <Card className="min-w-0 shadow-sm md:col-start-1 md:row-start-3">
              <CardContent className="p-4">
                <Button
                  variant="ghost"
                  className="w-full justify-start text-red-600 hover:text-red-700 hover:bg-red-50"
                  onClick={logout}
                >
                  <LogOut className="mr-3" size={20} />
                  로그아웃
                </Button>
              </CardContent>
            </Card>

            {/* App Info */}
            <div className="mt-2 text-center text-gray-500 md:col-span-2">
              <p className="text-sm">{SITE_SHORT_NAME}</p>
              <p className="text-xs">v{APP_VERSION}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
