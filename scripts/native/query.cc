#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <memory>
#include <stdexcept>
#include <sys/mman.h>
#include <sys/stat.h>

#include "cpu_provider_factory.h"
#include "onnxruntime_cxx_api.h"

namespace {
constexpr size_t max_tokens = 512;
constexpr size_t dimensions = 384;
constexpr int model_fd = 3;
constexpr std::array input_names{"input_ids", "attention_mask", "token_type_ids"};
constexpr std::array output_names{"last_hidden_state"};

void send(const void* data, size_t size) {
    if (std::fwrite(data, 1, size, stdout) != size || std::fflush(stdout) != 0)
        throw std::runtime_error("Could not write reply");
}

Ort::Session load_model(const Ort::Env& env, const Ort::SessionOptions& options) {
    struct stat info;
    if (fstat(model_fd, &info) != 0 || !S_ISREG(info.st_mode) || info.st_size <= 0)
        throw std::runtime_error("Could not open verified model");
    const auto size = static_cast<size_t>(info.st_size);
    void* data = mmap(nullptr, size, PROT_READ, MAP_PRIVATE, model_fd, 0);
    if (data == MAP_FAILED) throw std::runtime_error("Could not map verified model");
    const auto unmap = [size](void* mapping) { munmap(mapping, size); };
    const std::unique_ptr<void, decltype(unmap)> model(data, unmap);
    return Ort::Session(env, model.get(), size, options);
}

void serve(Ort::Session& session) {
    const auto memory = Ort::MemoryInfo::CreateCpu(OrtArenaAllocator, OrtMemTypeDefault);
    std::array<uint32_t, max_tokens> tokens;
    std::array<int64_t, max_tokens> ids;
    std::array<int64_t, max_tokens> mask;
    std::array<int64_t, max_tokens> types{};
    mask.fill(1);

    const uint32_t ready = 0;
    send(&ready, sizeof(ready));

    struct Reply {
        uint32_t id;
        std::array<float, dimensions> vector;
    } reply;
    static_assert(sizeof(Reply) == (1 + dimensions) * 4);

    std::array<uint32_t, 2> header;
    for (;;) {
        const auto received = std::fread(header.data(), 1, sizeof(header), stdin);
        if (received == 0 && std::feof(stdin)) return;
        if (received != sizeof(header)) throw std::runtime_error("Incomplete query header");
        const uint32_t id = header[0];
        const uint32_t count = header[1];
        if (id == 0 || count < 2 || count > max_tokens ||
            std::fread(tokens.data(), sizeof(uint32_t), count, stdin) != count)
            throw std::runtime_error("Invalid query frame");

        for (size_t i = 0; i < count; ++i) ids[i] = tokens[i];
        const std::array<int64_t, 2> shape{1, count};
        const auto tensor = [&](auto& data) {
            return Ort::Value::CreateTensor<int64_t>(memory, data.data(), count, shape.data(), shape.size());
        };
        const std::array inputs{tensor(ids), tensor(mask), tensor(types)};
        const auto outputs = session.Run(Ort::RunOptions{nullptr}, input_names.data(), inputs.data(),
                                         inputs.size(), output_names.data(), output_names.size());
        if (outputs[0].GetTensorTypeAndShapeInfo().GetShape() != std::vector<int64_t>{1, count, dimensions})
            throw std::runtime_error("Unexpected model output shape");

        const float* hidden = outputs[0].GetTensorData<float>();
        reply.vector.fill(0);
        for (size_t t = 0; t < count; ++t)
            for (size_t d = 0; d < dimensions; ++d)
                reply.vector[d] += hidden[t * dimensions + d];
        double squared = 0;
        for (const float value : reply.vector) squared += double(value) * value;
        if (!std::isfinite(squared) || squared <= 0) throw std::runtime_error("Invalid model output");
        const double scale = 1 / std::sqrt(squared);
        reply.id = id;
        for (size_t i = 0; i < dimensions; ++i) reply.vector[i] = static_cast<float>(reply.vector[i] * scale);
        send(&reply, sizeof(reply));
    }
}
}

int main() {
    try {
        if (Ort::GetVersionString() != DOWSE_ORT_VERSION)
            throw std::runtime_error("Incompatible ONNX Runtime");
        const Ort::Env env{ORT_LOGGING_LEVEL_ERROR, "dowse-query"};
        Ort::SessionOptions options;
        options.SetIntraOpNumThreads(1)
            .SetExecutionMode(ORT_SEQUENTIAL)
            .SetGraphOptimizationLevel(ORT_ENABLE_ALL)
            .AddConfigEntry("session.intra_op.allow_spinning", "0");
        Ort::ThrowOnError(OrtSessionOptionsAppendExecutionProvider_CPU(options, 1));
        auto session = load_model(env, options);
        serve(session);
        return 0;
    } catch (const std::exception& error) {
        std::fprintf(stderr, "%s\n", error.what());
        return 1;
    }
}
