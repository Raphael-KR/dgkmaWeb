import { usePublicInfo } from "@/lib/use-public-info";
import { usePublicPageSeo } from "@/lib/seo";
import { LegalPage } from "./legal-page";

export default function Privacy() {
  const { info, loading } = usePublicInfo();
  usePublicPageSeo("/privacy");

  return (
    <LegalPage title="개인정보 처리방침" revisionDate="2026년 12월 13일">
      {/* 제1조 개인정보의 처리목적 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제1조 (개인정보의 처리목적)</h3>
        <div className="space-y-2 text-gray-700">
          <p>동국대학교한의과대학동문회는 다음의 목적을 위하여 개인정보를 처리합니다:</p>
          <ul className="list-disc list-inside ml-4 space-y-1">
            <li>동문회 회원 가입 및 관리</li>
            <li>비영리민간단체 지원법 제2조·제4조의 등록요건 확인 및 회원명부 관리</li>
            <li>성명·휴대전화번호 기반 졸업생 명부 자동 매칭을 통한 동문 자격 확인</li>
            <li>매칭 실패 시 본회 카카오톡 채널을 통한 수동 확인 및 명부 정정</li>
            <li>
              이메일을 통한 동문회 공식 통지(공문·총회 소집 통지·정관 개정 공고·연회비 안내 등) 발송
            </li>
            <li>동문회 서비스 제공 및 운영</li>
            <li>동문회 행사 안내 및 참여 관리</li>
            <li>회비 납부 및 관리</li>
            <li>카카오 계정을 통한 로그인과 계정 관리</li>
            <li>회원 본인 화면과 열람 권한이 있는 동문 명부에 카카오 프로필 사진 표시</li>
            <li>생일 당일 본인 전용 인앱 축하 화면 제공</li>
            <li>
              동문회 공지 및 경조사 알림 수신을 위한 공식 카카오톡 채널 추가 및 채널 관계 확인
            </li>
            <li>동문 간 네트워킹 지원</li>
          </ul>
        </div>
      </section>

      {/* 제2조 개인정보의 처리 및 보유기간 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">
          제2조 (개인정보의 처리 및 보유기간)
        </h3>
        <div className="space-y-2 text-gray-700">
          <p>① 회원이 탈퇴하면 홈페이지 가입 프로필을 지체 없이 삭제합니다.</p>
          <p>
            ② 가입 승인 거부·승인 취소 후에는 관리자 재심사를 위해 신청정보와 기존 회원정보를
            보존합니다. 카카오 연결과 기존 게시물·회비·명부 연결을 유지하며, 다시 승인되기 전에는
            회원 서비스를 이용할 수 없습니다. 관리자가 거부된 신청을 삭제하면 카카오 연결을 해제한
            뒤 신청정보만 삭제하며, 기존 계정과 글·회비·명부 연결은 미승인 상태로 보존합니다.
          </p>
          <p>
            ③ 탈퇴·가입 거부·승인 취소 전에 시작된 로그인 요청을 차단하기 위해, 홈페이지는 계정을
            구별하는 값을 만들어 마지막 처리 시각과 함께 보관합니다.
          </p>
          <p>④ 다만, 다음의 정보에 대해서는 아래의 이유로 명시한 기간 동안 보존합니다:</p>
          <ul className="list-disc list-inside ml-4 space-y-1">
            <li>
              게시글·댓글·발행된 경조사: 서비스 기록의 연속성을 위해 작성자 연결을 제거한 뒤
              콘텐츠를 유지합니다.
            </li>
            <li>미발행 경조사 초안: 회원 탈퇴 시 삭제합니다.</li>
            <li>
              결제 기록: 사용자 연결을 제거하고 법령상 또는 회계상 필요한 기간 동안 보관할 수
              있습니다.
            </li>
          </ul>
          <p>
            ⑤ 회원은 ‘내 정보 → 계정 관리 → 회원 탈퇴’에서 탈퇴를 신청할 수 있습니다. 탈퇴하면
            홈페이지와 카카오 계정의 연결을 해제합니다.
          </p>
          <p>
            ⑥ 생년월일과 현재 주소는 회원 자격 유지 기간 동안 관리합니다. 탈퇴·사망으로 회원 신상
            정보의 이용 목적이 끝나면 파기합니다. 본인은 내 정보에서 입력값을 확인·수정할 수 있으며
            사무국에 처리 정지나 동의 철회를 요청할 수 있습니다.
          </p>
          <p>
            ⑦ 계정과 명부의 변경 경위를 확인하기 위해 등록·수정·삭제 이력을 영구 보관합니다. 대상과
            확인된 처리자의 동문 식별번호, 처리 주체, 일시, 작업 종류, 변경 항목명, 처리 경로와
            사유를 기록합니다. 변경 전후의 개인정보 값은 이력에 복사하지 않습니다. 본인은 계정
            관리에서 자신의 계정·명부 변경 항목과 처리 주체, 일시를 볼 수 있습니다. 처리 경로와
            사유, 내부 관리 항목을 포함한 전체 이력은 관리자만 열람할 수 있습니다.
          </p>
        </div>
      </section>

      {/* 제3조 개인정보의 수집항목 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">
          제3조 (처리하는 개인정보의 항목)
        </h3>
        <div className="space-y-4 text-gray-700">
          <div>
            <h4 className="font-medium mb-2">① 회원가입 시 수집항목</h4>
            <ul className="list-disc list-inside ml-4 space-y-1">
              <li>
                필수 항목으로 성명, 휴대전화번호, 이메일, 양력 생년월일, 현재 주소를 수집합니다.
              </li>
              <li>
                입회 신청 또는 기존 회원의 신상정보 확인 시각, 신청 문안 버전, 회칙과 회원 개인정보
                수집·이용에 각각 동의한 문안과 시각, 승인 시각과 방식을 기록합니다.
              </li>
              <li>
                개인정보 보호법 제15조제1항제1호에 따라 동의를 받습니다. 동의를 거부할 수 있으며
                필수 항목을 제공하지 않으면 신규 가입을 마칠 수 없습니다.{" "}
                <a href="/documents/consent/member-privacy-20261213.html" className="underline">
                  회원 개인정보 수집 및 이용 동의 전문
                </a>
              </li>
              <li>
                본인이 확인한 현재 주소의 시·도로 소속 지부를 배정합니다. 국외 주소는 해외 지부에
                배정합니다.
              </li>
              <li>
                ※ 입학년도·졸업년도·학부/대학원 구분 등은 별도 수집하지 않으며, 동문회가 사전 보유한
                졸업생 명부와의 매칭을 통해 자동으로 회원 정보에 연결됩니다.
              </li>
              <li>
                ※ 수집한 성명과 휴대전화번호는 졸업생 명부 매칭의 식별자로 사용되며, 매칭 실패 시
                본회 공식 카카오톡 채널을 통해 수동 확인 절차를 거칩니다.
              </li>
            </ul>
          </div>
          <div>
            <h4 className="font-medium mb-2">② 카카오톡 연동 시 수집항목</h4>
            <ul className="list-disc list-inside ml-4 space-y-1">
              <li>필수 동의항목: 이름, 이메일 주소, 휴대전화번호, 출생연도, 생일</li>
              <li>
                카카오에서 받은 음력 생일은 양력으로 바꿔 표시합니다. 회원은 표시된 생년월일을
                확인하거나 수정할 수 있으며, 날짜가 비어 있으면 양력으로 직접 입력합니다.
              </li>
              <li>선택 동의항목: 프로필 이미지, 운영 앱의 카카오톡 채널 추가 상태 및 내역</li>
              <li>
                국내 주소는 카카오 우편번호 서비스에서 기본주소를 선택한 뒤 홈페이지에서 상세주소를
                입력할 수 있습니다. 해외 주소를 포함해 전체 주소를 직접 입력할 수도 있습니다. 회원이
                확인한 주소를 저장하고 그 주소로 지부를 정합니다.
              </li>
              <li>
                카카오 회원번호: 동의항목과 구분되는 로그인 및 계정 식별용 내부 연결 식별자로
                서버에서 처리
              </li>
              <li>
                ※ 본 서비스는 휴대전화번호 제공에 동의한 카카오계정 사용자만 가입할 수 있습니다.
                휴대전화번호를 제공할 수 없거나 동의하지 않는 경우 가입이 제한됩니다.
              </li>
              <li>
                ※ 카카오톡 채널 추가 상태 및 내역은 동문회 공지 및 경조사 알림 수신을 위한 공식 채널
                추가와 채널 관계 확인에 사용합니다.
              </li>
              <li>※ 선택 항목에 동의하지 않아도 가입할 수 있습니다.</li>
              <li>※ 카카오 닉네임은 수집하지 않습니다.</li>
            </ul>
          </div>
          <div>
            <h4 className="font-medium mb-2">③ 서비스 이용 과정에서 자동 생성되는 정보</h4>
            <ul className="list-disc list-inside ml-4 space-y-1">
              <li>접속 IP 주소, 서비스 이용 기록</li>
              <li>쿠키, 접속 로그</li>
              <li>제2조제7항의 계정·명부 변경 이력</li>
            </ul>
          </div>
          <div>
            <h4 className="font-medium mb-2">④ 회원 기본정보 조회와 정정</h4>
            <p>
              생년월일과 현재 주소는 인증한 성명·휴대전화번호 및 입회 기록과 연계합니다. 본인과 해당
              업무를 담당하는 사무국만 확인할 수 있습니다. 사무국이 수동으로 정정할 때에는 확인
              근거를 사유로 입력합니다.
            </p>
          </div>
        </div>
      </section>

      {/* 제4조 개인정보의 제3자 제공 */}
      <section id="third-party-provision">
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제4조 (개인정보의 제3자 제공)</h3>
        <div className="space-y-2 text-gray-700">
          <p>① 동문회는 원칙적으로 이용자의 개인정보를 제3자에게 제공하지 않습니다.</p>
          <p>② 동문회는 다음의 경우에 필요한 범위에서 개인정보를 제공합니다.</p>
          <ul className="list-disc list-inside ml-4 space-y-1">
            <li>이용자가 사전에 동의한 경우</li>
            <li>
              법령의 규정에 의거하거나, 수사 목적으로 법령에 정해진 절차와 방법에 따라 수사기관의
              요구가 있는 경우
            </li>
          </ul>
          <h4 className="font-medium pt-2">③ 서울특별시에 제출하는 회원명부</h4>
          <p>
            동문회는 비영리민간단체 등록을 신청하거나 등록 후 서울특별시가 법령에 따라 등록요건
            확인을 위해 회원명부를 요구하는 경우, 명부에 기재해야 하는 회원의 정보만 별도 동의 없이
            제공합니다.
          </p>
          <dl className="legal-detail-grid">
            <dt className="font-medium">제공받는 자</dt>
            <dd>서울특별시</dd>
            <dt className="font-medium">이용 목적</dt>
            <dd>비영리민간단체 등록 심사 및 등록요건 유지 여부 점검</dd>
            <dt className="font-medium">제공 항목</dt>
            <dd>성명, 생년월일, 주소, 연락처(전화번호), 동문회 가입일자</dd>
            <dt className="font-medium">서울특별시의 보유·이용기간</dt>
            <dd>서울특별시가 공공기록물 관리 법령에 따라 해당 등록 서류에 적용하는 보존기간</dd>
            <dt className="font-medium">제공 근거</dt>
            <dd>
              「개인정보 보호법」 제15조제1항제2호 및 제17조제1항제2호, 「비영리민간단체 지원법」
              제4조제1항 및 같은 법 시행령 제3조제1항제4호
            </dd>
          </dl>
          <p>
            <a href="https://news.seoul.go.kr/gov/archives/78765" className="underline">
              서울특별시 등록 안내 및 회원명부 서식
            </a>
          </p>
        </div>
      </section>

      {/* 제5조 개인정보 처리위탁 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제5조 (개인정보 처리위탁)</h3>
        <div className="space-y-2 text-gray-700">
          <p>① 동문회는 서비스 제공을 위해 다음과 같이 개인정보 처리업무를 위탁합니다:</p>
          <ul className="list-disc list-inside ml-4 space-y-1">
            <li>위탁업체: 카카오</li>
            <li>위탁업무: 카카오 계정 인증 및 로그인 연결</li>
          </ul>
          <p>
            ② 위탁계약 시 개인정보보호법에 따라 개인정보가 안전하게 관리될 수 있도록 필요한 사항을
            규정합니다.
          </p>
        </div>
      </section>

      {/* 제5조의2 개인정보의 국외 이전 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제5조의2 (개인정보의 국외 이전)</h3>
        <div className="space-y-4 text-gray-700">
          <p>
            ① 동문회는 개인정보 보호법 제28조의8 제1항 제3호에 따라 서비스 제공에 필요한 계약의
            이행을 위하여 다음과 같이 개인정보 처리업무를 국외 사업자에게 위탁하고 개인정보를
            이전합니다.
          </p>

          <div className="border-y border-gray-200 divide-y divide-gray-200">
            <div className="py-4 space-y-3">
              <h4 className="font-semibold text-gray-900">Replit, Inc.</h4>
              <dl className="legal-detail-grid">
                <dt className="font-medium text-gray-900">이전 국가·연락처</dt>
                <dd>미국 · privacy@replit.com</dd>
                <dt className="font-medium text-gray-900">이전 항목</dt>
                <dd>
                  회원·계정 정보, 동문 명부 연결정보, 게시글·댓글·경조사·결제 기록, 업로드 파일,
                  접속 IP 및 서비스 이용 기록
                </dd>
                <dt className="font-medium text-gray-900">이전 목적</dt>
                <dd>웹 애플리케이션 호스팅·운영, 파일 저장, 백업 및 서비스 제공</dd>
                <dt className="font-medium text-gray-900">이전 시기·방법</dt>
                <dd>서비스 이용 및 정보 생성 시 암호화된 네트워크를 통해 지속적으로 이전</dd>
                <dt className="font-medium text-gray-900">보유·이용 기간</dt>
                <dd>
                  회원 탈퇴, 처리목적 달성 또는 위탁계약 종료 시까지. 다만, 관계 법령이나 백업
                  정책에 따라 필요한 기간 동안 보관될 수 있습니다.
                </dd>
              </dl>
            </div>

            <div className="py-4 space-y-3">
              <h4 className="font-semibold text-gray-900">Neon, LLC</h4>
              <dl className="legal-detail-grid">
                <dt className="font-medium text-gray-900">이전 국가·연락처</dt>
                <dd>미국(AWS 미국 동부 버지니아 북부 리전) · privacy@neon.tech</dd>
                <dt className="font-medium text-gray-900">이전 항목</dt>
                <dd>
                  데이터베이스에 저장되는 회원·계정 정보, 동문 명부 연결정보,
                  게시글·댓글·경조사·결제 기록, OAuth·세션 관련 식별정보
                </dd>
                <dt className="font-medium text-gray-900">이전 목적</dt>
                <dd>운영 PostgreSQL 데이터베이스 저장, 백업 및 운영</dd>
                <dt className="font-medium text-gray-900">이전 시기·방법</dt>
                <dd>서비스 이용 및 정보 생성 시 암호화된 네트워크를 통해 지속적으로 이전</dd>
                <dt className="font-medium text-gray-900">보유·이용 기간</dt>
                <dd>
                  회원 탈퇴, 처리목적 달성 또는 위탁계약 종료 시까지. 다만, 관계 법령이나 백업
                  정책에 따라 필요한 기간 동안 보관될 수 있습니다.
                </dd>
              </dl>
            </div>
          </div>

          <p>
            ② 이용자는 제8조에 기재된 이메일로 개인정보 보호책임자에게 요청하여 국외 이전을 거부할
            수 있습니다. 다만, 위 국외 이전은 서비스 제공에 필수적인 호스팅 및 데이터베이스 이용에
            수반되므로, 거부하는 경우 회원 가입 및 서비스 이용이 제한될 수 있습니다.
          </p>
        </div>
      </section>

      {/* 제6조 정보주체의 권리 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">
          제6조 (정보주체의 권리·의무 및 행사방법)
        </h3>
        <div className="space-y-2 text-gray-700">
          <p>① 이용자는 언제든지 다음 각 호의 개인정보 보호 관련 권리를 행사할 수 있습니다:</p>
          <ul className="list-disc list-inside ml-4 space-y-1">
            <li>개인정보 처리현황 통지 요구</li>
            <li>개인정보 열람 요구</li>
            <li>개인정보 정정·삭제 요구</li>
            <li>개인정보 처리정지 요구</li>
          </ul>
          <p>
            ② 권리 행사는 개인정보보호법 시행령 제41조제1항에 따라 서면, 전자우편, 모사전송(FAX)
            등을 통하여 하실 수 있습니다.
          </p>
        </div>
      </section>

      {/* 제7조 개인정보의 파기 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제7조 (개인정보의 파기)</h3>
        <div className="space-y-2 text-gray-700">
          <p>
            ① 개인정보는 보유기간의 경과, 처리목적 달성 등 그 개인정보가 불필요하게 되었을 때에는
            지체없이 파기합니다.
          </p>
          <p>
            ② 회원 탈퇴 시 카카오 연결 해제 성공 또는 이미 해제된 상태를 확인한 뒤 전화번호, 프로필
            사진, 생일, 카카오 회원번호, 이메일을 포함한 회원·신청정보를 삭제합니다. 가입 승인
            거부·승인 취소는 탈퇴와 구분하며, 재심사를 위한 정보는 제2조에 따라 보존합니다. 거부된
            신청 삭제는 카카오 연결 해제 후 신청정보만 삭제하며 회원 탈퇴로 처리하지 않습니다.
          </p>
          <p>
            ③ 회원이 탈퇴하면 같은 카카오 회원번호나 이메일로 접수한 가입 신청정보도 함께
            삭제합니다. 로그인 보안 기록과 계정·명부 변경 이력은 각각 제2조제3항과 제7항에 따라
            보관합니다.
          </p>
          <p>④ 파기의 절차 및 방법은 다음과 같습니다:</p>
          <ul className="list-disc list-inside ml-4 space-y-1">
            <li>파기절차: 선정된 개인정보는 개인정보 보호책임자의 승인을 받아 파기합니다.</li>
            <li>
              파기방법: 전자적 파일형태의 정보는 기록을 재생할 수 없는 기술적 방법을 사용합니다.
            </li>
          </ul>
        </div>
      </section>

      {/* 제8조 개인정보 보호책임자 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제8조 (개인정보 보호책임자)</h3>
        <div className="space-y-2 text-gray-700">
          <p>
            ① 개인정보 처리에 관한 업무를 총괄해서 책임지고, 개인정보 처리와 관련한 정보주체의
            불만처리 및 피해구제를 위하여 아래와 같이 개인정보 보호책임자를 지정합니다:
          </p>
          <div className="bg-gray-50 p-4 rounded-lg mt-3">
            <p className="font-medium">개인정보 보호책임자</p>
            <p>성명: 박종웅</p>
            <p>직책: 동국대학교한의과대학동문회 수석부회장</p>
            <p>
              이메일: {info?.profile.contact.email ?? (loading ? "확인 중" : "문의처 확인 불가")}
            </p>
          </div>
        </div>
      </section>

      {/* 제9조 개인정보 처리방침 변경 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제9조 (개인정보 처리방침 변경)</h3>
        <div className="space-y-2 text-gray-700">
          <p>
            ① 이 개인정보처리방침은 시행일로부터 적용되며, 법령 및 방침에 따른 변경내용의 추가, 삭제
            및 정정이 있는 경우에는 변경사항의 시행 7일 전부터 공지사항을 통하여 고지할 것입니다.
          </p>
        </div>
      </section>

      {/* 부칙 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">부칙</h3>
        <div className="space-y-2 text-gray-700">
          <p>본 방침은 2026년 7월 13일부터 시행됩니다.</p>
        </div>
      </section>

      {/* 문의 */}
      <section className="border-t pt-6">
        <h3 className="text-lg font-semibold mb-3 tp-text-body">개인정보 관련 문의</h3>
        <div className="bg-gray-50 p-4 rounded-lg">
          <p className="font-medium">동국대학교한의과대학동문회</p>
          <p className="text-gray-600">개인정보보호 담당자</p>
          <p className="text-gray-600">
            이메일: {info?.profile.contact.email ?? (loading ? "확인 중" : "문의처 확인 불가")}
          </p>
        </div>
      </section>
    </LegalPage>
  );
}
