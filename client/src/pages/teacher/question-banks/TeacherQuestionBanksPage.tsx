import { useEffect, useState } from "react";
import { BookOpen, Plus } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Card } from "@/components/ui/Card";
import { Button, ButtonLink } from "@/components/ui/Button";
import { Form, FormField } from "@/components/ui/Form";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/Textarea";
import { Heading, Text } from "@/components/ui/Typography";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { PageStateCard } from "@/components/shared/PageStateCard";
import {
  useAcademicCatalogQuery,
  useBanksListQuery,
  useCreateSubjectMutation,
  useDeleteBankMutation,
} from "@/api";
import { toast } from "@/utils/toast";

export default function TeacherQuestionBanksPage() {
  const { data: catalog } = useAcademicCatalogQuery();
  const semesters = catalog?.semesters ?? [];
  const [selectedSemesterId, setSelectedSemesterId] = useState<number>(0);

  useEffect(() => {
    if (semesters.length === 0) {
      setSelectedSemesterId(0);
      return;
    }
    const exists = semesters.some((s) => s.id === selectedSemesterId);
    if (!exists) {
      const current = semesters.find((s) => s.isCurrent) ?? semesters[0];
      setSelectedSemesterId(current.id);
    }
  }, [semesters, selectedSemesterId]);

  const { data: banks = [], isLoading } = useBanksListQuery(
    selectedSemesterId > 0 ? { semesterId: selectedSemesterId } : undefined,
  );
  const createSubjectMutation = useCreateSubjectMutation();
  const deleteBankMutation = useDeleteBankMutation();

  const [deleteBankId, setDeleteBankId] = useState<number | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [subjCode, setSubjCode] = useState("");
  const [subjName, setSubjName] = useState("");
  const [subjDept, setSubjDept] = useState("CNTT");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});

  const activeSemester =
    semesters.find((s) => s.id === selectedSemesterId) ?? null;

  async function handleCreateSubjectAndBank(e: React.FormEvent) {
    e.preventDefault();
    const next: Record<string, string | undefined> = {};
    if (!subjCode.trim()) next.code = "Nhập mã môn học";
    if (!subjName.trim()) next.name = "Nhập tên môn học";
    setErrors(next);
    if (Object.keys(next).length > 0) return;

    try {
      const created = await createSubjectMutation.mutateAsync({
        code: subjCode.trim().toUpperCase(),
        name: subjName.trim(),
        department: subjDept.trim() || "CNTT",
        semesterId: selectedSemesterId || undefined,
        description: description.trim(),
        tags: tags
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      });
      toast.success(
        `Đã tạo môn ${created.code} — ${created.name} kèm ngân hàng câu hỏi`,
      );
      setShowCreate(false);
      setSubjCode("");
      setSubjName("");
      setSubjDept("CNTT");
      setDescription("");
      setTags("");
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : "Không thể tạo môn học và ngân hàng câu hỏi",
      );
    }
  }

  return (
    <div className="space-y-4">
      <header className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <Heading level={1} className="text-lg font-bold">
            Ngân hàng câu hỏi
          </Heading>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {semesters.length > 0 && (
            <select
              aria-label="Chọn kỳ học"
              className="min-h-10 rounded-lg border border-line-subtle bg-surface-card px-3 text-sm"
              value={selectedSemesterId}
              onChange={(e) => setSelectedSemesterId(Number(e.target.value))}
            >
              {semesters.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.code} — {s.label}
                  {s.isCurrent ? " (Hiện tại)" : ""}
                </option>
              ))}
            </select>
          )}
          <ButtonLink
            to="/teacher/academic"
            variant="outline"
            size="sm"
            leftIcon={<BookOpen size={14} />}
          >
            Kỳ học &amp; Môn học
          </ButtonLink>
          <Button
            type="button"
            variant="primary"
            size="sm"
            leftIcon={<Plus size={14} />}
            onClick={() => setShowCreate((v) => !v)}
          >
            {showCreate ? "Đóng form" : "Thêm môn & ngân hàng"}
          </Button>
        </div>
      </header>

      {showCreate && (
        <Card
          as="section"
          className="border border-line-subtle bg-surface-card p-4 shadow-none"
        >
          <Form
            onSubmit={(e) => void handleCreateSubjectAndBank(e)}
            noValidate
            className="space-y-3"
          >
            <Text size="xs" tone="muted">
              {activeSemester
                ? `Tạo môn học mới trong kỳ ${activeSemester.code} (${activeSemester.label}) — hệ thống tự khởi tạo ngân hàng 1-1.`
                : "Chưa có kỳ học — hệ thống sẽ tự khởi tạo kỳ mặc định HK1 cùng môn học và ngân hàng 1-1."}
            </Text>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <FormField
                id="subj-code"
                label="Mã môn"
                error={errors.code}
                required
              >
                <Input
                  id="subj-code"
                  value={subjCode}
                  onChange={(e) => {
                    setSubjCode(e.target.value);
                    setErrors((p) => ({ ...p, code: undefined }));
                  }}
                  placeholder="VD: IT4062"
                />
              </FormField>
              <FormField
                id="subj-name"
                label="Tên môn học"
                error={errors.name}
                required
              >
                <Input
                  id="subj-name"
                  value={subjName}
                  onChange={(e) => {
                    setSubjName(e.target.value);
                    setErrors((p) => ({ ...p, name: undefined }));
                  }}
                  placeholder="VD: Lập trình mạng"
                />
              </FormField>
              <FormField id="subj-dept" label="Khoa / Bộ môn">
                <Input
                  id="subj-dept"
                  value={subjDept}
                  onChange={(e) => setSubjDept(e.target.value)}
                  placeholder="CNTT"
                />
              </FormField>
            </div>
            <FormField id="bank-desc" label="Mô tả ngân hàng">
              <Textarea
                id="bank-desc"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                rows={2}
              />
            </FormField>
            <FormField
              id="bank-tags"
              label="Tags"
              hint="Cách nhau bởi dấu phẩy"
            >
              <Input
                id="bank-tags"
                value={tags}
                onChange={(e) => setTags(e.target.value)}
                placeholder="giữa kỳ, cuối kỳ"
              />
            </FormField>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              disabled={createSubjectMutation.isPending}
            >
              Lưu môn &amp; ngân hàng
            </Button>
          </Form>
        </Card>
      )}

      {isLoading ? (
        <PageStateCard message="Đang tải danh sách ngân hàng câu hỏi..." />
      ) : banks.length === 0 ? (
        <PageStateCard message="Kỳ học này chưa có môn học / ngân hàng câu hỏi nào." />
      ) : (
        <ul className="m-0 list-none space-y-3 p-0">
          {banks.map((bank) => (
            <li key={bank.id}>
              <Card
                as="article"
                className="border border-line-subtle bg-surface-card p-4 shadow-none"
              >
                <header className="mb-2 flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <Heading level={2} className="text-base font-bold">
                      {bank.subjectCode} — {bank.subjectName}
                    </Heading>
                    {bank.name !== bank.subjectName && (
                      <Text size="xs" tone="muted">
                        {bank.name}
                      </Text>
                    )}
                  </div>
                  <Badge tone="neutral" size="sm">
                    {bank.questionCount} câu
                  </Badge>
                </header>
                {bank.description && (
                  <Text size="sm" tone="muted" className="mb-2 block">
                    {bank.description}
                  </Text>
                )}
                {bank.tags.length > 0 && (
                  <div className="mb-3 flex flex-wrap gap-1.5">
                    {bank.tags.map((tag) => (
                      <Badge key={tag} tone="info" size="sm">
                        {tag}
                      </Badge>
                    ))}
                  </div>
                )}
                <footer className="flex flex-wrap gap-2">
                  <ButtonLink
                    to={`/teacher/question-banks/${bank.id}`}
                    variant="primary"
                    size="sm"
                  >
                    Chi tiết
                  </ButtonLink>
                  <ButtonLink
                    to={`/teacher/question-banks/${bank.id}/questions/new`}
                    variant="outline"
                    size="sm"
                  >
                    Thêm câu hỏi
                  </ButtonLink>
                  <ButtonLink
                    to={`/teacher/question-banks/${bank.id}/import`}
                    variant="outline"
                    size="sm"
                  >
                    Nạp Excel
                  </ButtonLink>
                  <Button
                    type="button"
                    variant="danger"
                    size="sm"
                    onClick={() => setDeleteBankId(bank.id)}
                  >
                    Xóa
                  </Button>
                </footer>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={Boolean(deleteBankId)}
        onClose={() => setDeleteBankId(null)}
        title="Xóa môn học và ngân hàng câu hỏi?"
        description={`Ngân hàng của môn “${banks.find((b) => b.id === deleteBankId)?.subjectName ?? ""}” và môn học tương ứng sẽ bị gỡ bỏ (câu hỏi được lưu trữ ARCHIVED).`}
        confirmLabel="Xóa"
        cancelLabel="Hủy"
        variant="danger"
        onConfirm={async () => {
          if (!deleteBankId) return;
          try {
            await deleteBankMutation.mutateAsync(deleteBankId);
            setDeleteBankId(null);
            toast.success("Đã xóa môn học và ngân hàng câu hỏi");
          } catch (err) {
            toast.error(
              err instanceof Error
                ? err.message
                : "Không thể xóa ngân hàng câu hỏi",
            );
          }
        }}
      />
    </div>
  );
}
