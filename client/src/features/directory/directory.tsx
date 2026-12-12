import { useScrollToTop } from "@/hooks/use-scroll-to-top";
import {
  ADMIN_DIRECTORY_ENDPOINT,
  DIRECTORY_FILTERS,
  type DirectoryFilter,
  type DirectoryResult,
} from "@shared/contracts/directory";
import { Link } from "wouter";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DirectoryMemberCard } from "@/components/directory-member-card";
import { QueryError } from "@/components/query-error";
import { useAuth } from "@/features/auth";
import { Search, Users, Info } from "lucide-react";
import { KakaoGroupCard } from "./kakao-group-card";

const pageSize = 50;

export default function Directory() {
  const [page, setPage] = useState(1);
  const [searchTerm, setSearchTerm] = useState("");
  const [filter, setFilter] = useState<DirectoryFilter>("전체");
  const { user } = useAuth();

  // 페이지 로드 시 최상단으로 스크롤
  useScrollToTop();

  const { data, isError, isFetching, refetch } = useQuery<DirectoryResult>({
    queryKey: [user?.isAdmin ? ADMIN_DIRECTORY_ENDPOINT : "/api/alumni"],
    enabled: !!user,
    gcTime: 0,
    staleTime: 0,
    refetchOnWindowFocus: true,
  });

  const alumni = !isFetching && !isError ? (data?.alumni ?? []) : [];
  const total = data?.total ?? 0;
  const hasScope = data?.hasScope ?? false;

  const filteredAlumni = alumni.filter((person) => {
    if (user?.isAdmin && filter !== "전체" && !person.management?.filters.includes(filter))
      return false;
    if (!searchTerm.trim()) return true;
    const term = searchTerm.toLowerCase();
    return (
      person.name.toLowerCase().includes(term) ||
      person.generation.includes(searchTerm) ||
      (person.graduationYear?.toString().includes(searchTerm) ?? false)
    );
  });

  const pages = user?.isAdmin ? Math.max(1, Math.ceil(filteredAlumni.length / pageSize)) : 1;
  const current = Math.min(page, pages);
  const visible = user?.isAdmin
    ? filteredAlumni.slice((current - 1) * pageSize, current * pageSize)
    : filteredAlumni;

  return (
    <div className="member-screen">
      <div className="member-container">
        <div>
          <h1 className="mb-2 text-xl font-bold md:text-3xl">명부</h1>
          <p className="text-sm text-gray-500 mb-6">
            {user?.isAdmin
              ? "전체 동문 명부를 볼 수 있어요."
              : "홈페이지에 가입한, 같은 기수 또는 같은 지역 동문을 볼 수 있어요."}
          </p>

          <div className="mb-6 grid items-center gap-4 md:grid-cols-[minmax(0,1fr)_18rem]">
            {/* Search */}
            <div className="flex flex-wrap items-center gap-2">
              {user?.isAdmin && (
                <label className="flex items-center gap-2 text-sm font-medium">
                  분류
                  <select
                    value={filter}
                    onChange={(event) => {
                      setFilter(event.target.value as DirectoryFilter);
                      setPage(1);
                    }}
                    className="h-10 rounded-md border bg-background px-2"
                  >
                    {DIRECTORY_FILTERS.map((option) => (
                      <option key={option}>{option}</option>
                    ))}
                  </select>
                </label>
              )}
              <div className="relative min-w-40 flex-1">
                <Search className="absolute left-3 top-3 text-gray-400" size={20} />
                <Input
                  placeholder="이름 또는 기수로 검색"
                  aria-label="동문 이름 또는 기수 검색"
                  value={searchTerm}
                  onChange={(e) => {
                    setSearchTerm(e.target.value);
                    setPage(1);
                  }}
                  className="pl-10"
                  disabled={isError || !hasScope}
                />
              </div>
            </div>

            {/* Statistics */}
            <Card className="shadow-sm">
              <CardContent className="p-4">
                <div className="flex items-center space-x-3">
                  <div className="w-12 h-12 bg-blue-100 rounded-lg flex items-center justify-center">
                    <Users className="text-blue-600" size={24} />
                  </div>
                  <div>
                    <p className="text-sm text-gray-600">
                      {user?.isAdmin ? "조회된 동문" : "열람 가능한 동문"}
                    </p>
                    <p className="text-xl font-bold">
                      {isFetching || isError
                        ? "—"
                        : `${(user?.isAdmin ? filteredAlumni.length : total).toLocaleString()}명`}
                    </p>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {!isError && hasScope && pages > 1 && (
            <nav className="mb-4 flex items-center justify-center gap-3" aria-label="명부 페이지">
              <Button
                variant="outline"
                disabled={current === 1}
                onClick={() => setPage(current - 1)}
              >
                이전
              </Button>
              <select
                aria-label="페이지 선택"
                className="h-10 rounded-md border bg-background px-2 text-sm"
                value={current}
                onChange={(event) => setPage(Number(event.target.value))}
              >
                {Array.from({ length: pages }, (_, index) => (
                  <option key={index} value={index + 1}>
                    {index + 1} / {pages}
                  </option>
                ))}
              </select>
              <Button
                variant="outline"
                disabled={current === pages}
                onClick={() => setPage(current + 1)}
              >
                다음
              </Button>
            </nav>
          )}

          {/* 본문 상태별 렌더링 */}
          {isError ? (
            <QueryError
              message="동문 명부를 불러오지 못했습니다."
              onRetry={() => void refetch()}
              retrying={isFetching}
            />
          ) : isFetching ? (
            <div className="directory-grid">
              {[0, 1, 2].map((i) => (
                <Card key={i} className="shadow-sm">
                  <CardContent className="p-4">
                    <div className="flex items-center space-x-3 animate-pulse">
                      <div className="w-10 h-10 bg-gray-200 rounded-full" />
                      <div className="flex-1 space-y-2">
                        <div className="h-4 bg-gray-200 rounded w-1/3" />
                        <div className="h-3 bg-gray-100 rounded w-2/3" />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : !hasScope ? (
            // 기수/지역 정보가 없어 열람 범위를 정할 수 없는 경우 안내
            <Card className="shadow-sm border-yellow-200 bg-yellow-50">
              <CardContent className="p-6 text-center">
                <div className="w-12 h-12 bg-yellow-100 rounded-full mx-auto mb-4 flex items-center justify-center">
                  <Info className="text-yellow-600" size={24} />
                </div>
                <h3 className="font-bold text-gray-800 mb-2">동문을 보려면 정보가 필요해요</h3>
                <p className="text-sm text-gray-600">
                  등록된 졸업기수와 지부가 없어 열람할 회원을 찾을 수 없습니다.
                </p>
              </CardContent>
            </Card>
          ) : filteredAlumni.length === 0 ? (
            <Card>
              <CardContent className="p-6 text-center">
                <p className="text-gray-500">
                  {searchTerm.trim() ? "검색 결과가 없습니다." : "열람 가능한 동문이 없습니다."}
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="directory-grid">
              {visible.map((person, index) =>
                user?.isAdmin && person.management ? (
                  <Link
                    key={person.management.id}
                    href={`/directory/${person.management.id}`}
                    aria-label={`${person.name} 회원 상세`}
                    className="block rounded-lg hover:ring-1 hover:ring-border focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <DirectoryMemberCard member={person} />
                  </Link>
                ) : (
                  <DirectoryMemberCard key={index} member={person} />
                ),
              )}
            </div>
          )}

          <KakaoGroupCard />
        </div>
      </div>
    </div>
  );
}
