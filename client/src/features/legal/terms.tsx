import { usePublicPageSeo } from "@/lib/seo";
import { usePublicInfo } from "@/lib/use-public-info";
import { LegalPage } from "./legal-page";

export default function Terms() {
  const { info, loading } = usePublicInfo();
  usePublicPageSeo("/terms");

  return (
    <LegalPage title="동국대학교한의과대학동문회 서비스 이용약관" revisionDate="2026년 7월 14일">
      {/* 제1조 목적 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제1조 (목적)</h3>
        <p className="text-gray-700 leading-relaxed">
          본 약관은 동국대학교한의과대학동문회(이하 "동문회")가 제공하는 온라인 서비스(이하
          "서비스")의 이용조건 및 절차, 동문회와 이용자의 권리, 의무, 책임사항 등을 규정함을
          목적으로 합니다.
        </p>
      </section>

      {/* 제2조 정의 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제2조 (정의)</h3>
        <div className="space-y-2 text-gray-700">
          <p>
            ① "서비스"란 동문회가 제공하는 동문 네트워킹, 정보 공유, 회비 관리 등의 온라인 서비스를
            의미합니다.
          </p>
          <p>
            ② "이용자"란 본 약관에 따라 서비스를 이용하는 동국대학교 한의과대학 졸업생을 의미합니다.
          </p>
          <p>③ "카카오 로그인"이란 카카오 계정을 통한 로그인 기능을 의미합니다.</p>
        </div>
      </section>

      {/* 제3조 약관의 효력과 변경 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제3조 (약관의 효력과 변경)</h3>
        <div className="space-y-2 text-gray-700">
          <p>① 본 약관은 서비스를 이용하고자 하는 모든 이용자에게 그 효력이 발생합니다.</p>
          <p>
            ② 동문회는 필요한 경우 관련 법령을 위배하지 않는 범위에서 본 약관을 개정할 수 있습니다.
          </p>
          <p>
            ③ 약관이 개정되는 경우, 개정된 약관의 적용일자 및 개정사유를 명시하여 현행약관과 함께
            공지합니다.
          </p>
        </div>
      </section>

      {/* 제4조 서비스의 제공 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제4조 (서비스의 제공)</h3>
        <div className="space-y-2 text-gray-700">
          <p>① 동문회는 다음과 같은 서비스를 제공합니다:</p>
          <ul className="list-disc list-inside ml-4 space-y-1">
            <li>동문 게시판 및 정보 공유</li>
            <li>동문회 행사 안내 및 참여</li>
            <li>회비 납부 및 관리</li>
            <li>동문 네트워킹 및 연락처 서비스</li>
          </ul>
          <p>② 서비스는 연중무휴, 1일 24시간 제공함을 원칙으로 합니다.</p>
        </div>
      </section>

      {/* 제5조 회원가입 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제5조 (회원가입)</h3>
        <div className="space-y-2 text-gray-700">
          <p>
            ① 동국대학교 한의과대학 또는 동 대학원 졸업생은 카카오로 본인을 확인하고 입회를
            신청합니다.
          </p>
          <p>
            ② 동문회의 목적과 설립 취지에 찬동하는 분이 홈페이지에서 회원 신상신고와 함께 가입을
            신청하면 동문 명부와 대조합니다. 자동 대조로 확인하기 어려운 신청은 관리자 심사를
            거칩니다.
          </p>
          <p>③ 카카오 로그인을 통한 가입을 지원하며, 이때 카카오 서비스 약관도 함께 적용됩니다.</p>
        </div>
      </section>

      {/* 제6조 개인정보 보호 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제6조 (개인정보 보호)</h3>
        <div className="space-y-2 text-gray-700">
          <p>① 동문회는 이용자의 개인정보를 관련 법령에 따라 보호합니다.</p>
          <p>② 수집하는 개인정보는 다음과 같습니다:</p>
          <ul className="list-disc list-inside ml-4 space-y-1">
            <li>
              필수정보: 성명, 휴대전화번호, 이메일, 양력 생년월일, 현재 주소 및 입회 신청·승인 기록
            </li>
            <li>선택정보: 프로필 사진, 운영 앱의 카카오톡 채널 추가 상태 및 내역</li>
          </ul>
          <p>
            ③ 회원 인증은 카카오 OAuth를 통해 진행되며, 카카오 회원번호는 동의항목과 구분되는 로그인
            내부 연결 식별자로 서버에서 처리됩니다.
          </p>
          <p>
            ④ 성명과 휴대전화번호는 동문회가 보유한 졸업생 명부와의 자동 매칭을 통해 동문 자격을
            확인하기 위한 식별자(키)로 사용됩니다. 매칭에 실패한 경우 본회 공식 카카오톡 채널을 통한
            수동 확인 절차를 거쳐 가입을 처리합니다.
          </p>
          <p>
            ⑤ 프로필 사진은 내 정보 표시에, 생일은 생일 당일 본인 전용 인앱 축하 화면 제공에
            사용합니다. 카카오톡 채널 추가 상태 및 내역은 동문회 공지 및 경조사 알림 수신을 위한
            공식 채널 추가와 채널 관계 확인에 사용합니다. 선택정보에 동의하지 않아도 가입할 수
            있습니다.
          </p>
          <p>
            ⑥ 동문회는 회원이 동의했거나 법령에 근거가 있는 경우에 개인정보를 제3자에게 제공합니다.
            개인정보의 처리·보유·파기에 관한 사항은{" "}
            <a href="/privacy" className="underline">
              개인정보 처리방침
            </a>
            에 따릅니다.
          </p>
        </div>
      </section>

      {/* 제7조 카카오 로그인 서비스 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제7조 (카카오 로그인 서비스)</h3>
        <div className="space-y-2 text-gray-700">
          <p>① 서비스는 카카오 계정을 통한 카카오 로그인 서비스를 제공합니다.</p>
          <p>
            ② 카카오 로그인은 이용자의 동의하에 이루어지며, 회원 탈퇴 시 앱과 카카오 계정의 연결을
            해제합니다.
          </p>
          <p>③ 카카오 로그인은 카카오의 서비스 정책에 따라 제한될 수 있습니다.</p>
        </div>
      </section>

      {/* 제8조 이용자의 의무 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제8조 (이용자의 의무)</h3>
        <div className="space-y-2 text-gray-700">
          <p>① 이용자는 다음 행위를 하여서는 안 됩니다:</p>
          <ul className="list-disc list-inside ml-4 space-y-1">
            <li>타인의 개인정보를 도용하거나 허위 정보를 등록하는 행위</li>
            <li>서비스의 안정적 운영을 방해하는 행위</li>
            <li>다른 이용자에게 피해를 주는 행위</li>
            <li>법령 또는 공서양속에 위반되는 행위</li>
          </ul>
          <p>② 이용자는 본인의 계정 정보를 안전하게 관리할 책임이 있습니다.</p>
        </div>
      </section>

      {/* 제9조 서비스 제한 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제9조 (서비스 이용 제한)</h3>
        <div className="space-y-2 text-gray-700">
          <p>① 동문회는 이용자가 본 약관을 위반한 경우 서비스 이용을 제한할 수 있습니다.</p>
          <p>② 시스템 점검, 보수, 교체 등의 경우 서비스 제공을 일시 중단할 수 있습니다.</p>
        </div>
      </section>

      {/* 제10조 면책조항 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제10조 (면책조항)</h3>
        <div className="space-y-2 text-gray-700">
          <p>
            ① 동문회는 천재지변, 전쟁, 기타 불가항력으로 인해 서비스를 제공할 수 없는 경우 책임이
            면제됩니다.
          </p>
          <p>
            ② 동문회는 이용자의 귀책사유로 인한 서비스 이용의 장애에 대해서는 책임지지 않습니다.
          </p>
          <p>
            ③ 이용자 상호간 또는 이용자와 제3자 상호간에 서비스를 매개로 발생한 분쟁에 대해서는
            개입하지 않습니다.
          </p>
        </div>
      </section>

      {/* 제11조 분쟁해결 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">제11조 (분쟁해결)</h3>
        <div className="space-y-2 text-gray-700">
          <p>
            ① 서비스 이용과 관련하여 분쟁이 발생한 경우, 동문회와 이용자는 신의에 따라 해결하도록
            노력합니다.
          </p>
          <p>② 분쟁이 해결되지 않는 경우, 관련 법령 및 민사소송법에 따라 해결합니다.</p>
        </div>
      </section>

      {/* 부칙 */}
      <section>
        <h3 className="text-lg font-semibold mb-3 tp-text-body">부칙</h3>
        <div className="space-y-2 text-gray-700">
          <p>본 약관은 2026년 7월 12일부터 시행됩니다.</p>
        </div>
      </section>

      {/* 문의 연락처 */}
      <section className="border-t pt-6">
        <h3 className="text-lg font-semibold mb-3 tp-text-body">문의 연락처</h3>
        <div className="bg-gray-50 p-4 rounded-lg">
          <p className="font-medium">동국대학교한의과대학동문회</p>
          <p className="text-gray-600">
            이메일: {info?.profile.contact.email ?? (loading ? "확인 중" : "문의처 확인 불가")}
          </p>
        </div>
      </section>
    </LegalPage>
  );
}
